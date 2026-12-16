import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { auditLog, companies, customers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-18c (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-101 to D-105): customer receipts, their allocation to open
// invoices and AR aging, end to end against the ADR's acceptance criteria. All data is the fictional demo tenant.
let h: Harness;
const cid: Record<string, string> = {};
const cus: Record<string, string> = {};
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  for (const c of await h.conn.db.select().from(customers).where(eq(customers.companyId, cid['HOLD-01']!))) cus[c.code] = c.id;
});
afterAll(async () => {
  await h.close();
});

type Body = Record<string, any> & { errors?: { message: string }[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST', url: string, opts: { company?: string; body?: unknown } = {}) => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `rcpt-${++n}` } : {}) },
    payload: (opts.body ?? (method === 'POST' ? {} : undefined)) as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const messages = (b: Body) => [b.title, b.detail, ...(b.errors ?? []).map(e => e.message)].join(' | ');
const ok = (r: { status: number; body: Body }, status = 200) => {
  expect(r.status, messages(r.body)).toBe(status);
  return r.body;
};
const refused = (r: { status: number; body: Body }, pattern: RegExp, status = 422) => {
  expect(r.status, messages(r.body)).toBe(status);
  expect(messages(r.body)).toMatch(pattern);
};
const journalLinesOf = async (journalId: string) => {
  const j = ok(await call('demo-auditor', 'GET', `/v1/finance/journals/${journalId}`));
  return (j.lines as Body[]).map(l => [l.accountCode, l.debit, l.credit]);
};
const reconciled = async () => {
  const r = ok(await call('demo-auditor', 'GET', '/v1/receivables/reconciliation'));
  expect(r.reconciled, JSON.stringify(r)).toBe(true);
  return r;
};

/** A posted service invoice of 1,000.000 + 5% VAT = 1,050.000 for the customer, on `date`. */
async function postedInvoice(customer: string, date: string, unitPrice = '1000') {
  const created = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { body: { customerId: cus[customer], orderDate: '2026-12-01', lines: [{ lineType: 'SERVICE', description: 'Maintenance visit', quantity: '1', uom: 'JOB', unitPrice, taxCode: 'VAT-STD', accountCode: '4030' }] } }), 201);
  const so = ok(await call('demo-sales', 'POST', `/v1/sales/orders/${created.id}/submit`));
  ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/release`));
  const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: date, lines: [{ orderLineId: so.lines[0].id, quantity: '1' }] } }), 201);
  return ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/post`));
}
const receiptBody = (amount: string, bankAccountCode = '1011') => ({ customerId: cus['CUS-0002'], receiptDate: '2026-12-10', bankAccountCode, amount, reference: 'Bank transfer TT-DEMO-77' });
const itemsOf = async (customer: string) => (ok(await call('demo-ar', 'GET', `/v1/receivables/open-items?customerId=${cus[customer]}`)).data as Body[]).sort((a, b) => a.dueDate.localeCompare(b.dueDate));

describe('receipts (D-101): entered by one person, posted by another, Dr bank Cr AR control', () => {
  let older: Body;
  let newer: Body;
  let receipt: Body;
  beforeAll(async () => {
    newer = await postedInvoice('CUS-0002', '2026-12-05');
    older = await postedInvoice('CUS-0002', '2026-12-01');
  });

  it('accepts only an active, reconcilable asset posting account of the company', async () => {
    refused(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: receiptBody('100', '1020') }), /control account/);
    refused(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: receiptBody('100', '4020') }), /not a bank or cash account/);
    refused(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: receiptBody('100', '1010') }), /header account/);
    refused(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: receiptBody('0') }), /positive/);
    expect((await call('demo-sales', 'POST', '/v1/receivables/receipts', { body: receiptBody('100') })).status).toBe(403);
  });

  it('posts once, by someone other than the creator, numbered at posting', async () => {
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: receiptBody('1500') }), 201);
    expect(draft).toMatchObject({ number: null, status: 'DRAFT', amount: '1500.000', bankAccountCode: '1011', unallocatedAmount: '0.000' });
    refused(await call('demo-ar', 'POST', `/v1/receivables/receipts/${draft.id}/post`), /another person must post it/, 403);
    expect((await call('demo-sales', 'POST', `/v1/receivables/receipts/${draft.id}/post`)).status).toBe(403);
    receipt = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${draft.id}/post`));
    expect(receipt).toMatchObject({ status: 'POSTED', unallocatedAmount: '1500.000' });
    expect(receipt.number).toMatch(/^RCPT-/);
    expect(await journalLinesOf(receipt.journalId)).toEqual([
      ['1011', '1500.000', '0.000'],
      ['1020', '0.000', '1500.000']
    ]);
    const again = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${draft.id}/post`));
    expect(again.journalId).toBe(receipt.journalId);
    // Unallocated cash is a credit the customer holds: the sub-ledger still reconciles with the ledger (2,100 - 1,500 = 600).
    const r = await reconciled();
    expect(r).toMatchObject({ postedBySubLedger: '600.000', unappliedCash: '1500.000', openItems: '600.000' });
  });

  it('allocates oldest first (D-103): the older invoice closes, the newer is part settled, the rest stays unallocated', async () => {
    receipt = ok(await call('demo-ar', 'POST', `/v1/receivables/receipts/${receipt.id}/allocate`, { body: { mode: 'OLDEST_FIRST' } }));
    expect(receipt).toMatchObject({ allocatedAmount: '1500.000', unallocatedAmount: '0.000' });
    expect(receipt.allocations.map((a: Body) => [a.invoiceNumber, a.amount])).toEqual([
      [older.number, '1050.000'],
      [newer.number, '450.000']
    ]);
    const items = await itemsOf('CUS-0002');
    expect(items.map(i => [i.invoiceId, i.status, i.settledAmount, i.outstanding])).toEqual([
      [older.id, 'CLOSED', '1050.000', '0.000'],
      [newer.id, 'OPEN', '450.000', '600.000']
    ]);
    refused(await call('demo-ar', 'POST', `/v1/receivables/receipts/${receipt.id}/allocate`, { body: { mode: 'OLDEST_FIRST' } }), /fully allocated/);
    // Exposure counts only what is still open on the invoices.
    const credit = ok(await call('demo-sales', 'GET', `/v1/customers/${cus['CUS-0002']}/credit`));
    expect(credit.openItems).toBe('600.000');
    const r = await reconciled();
    expect(r).toMatchObject({ openItems: '600.000', unappliedCash: '0.000' });
  });

  it('checks a manual allocation against the outstanding balance and what is left on the receipt', async () => {
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: receiptBody('500') }), 201);
    const second = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${draft.id}/post`));
    const [, open] = await itemsOf('CUS-0002');
    refused(await call('demo-ar', 'POST', `/v1/receivables/receipts/${second.id}/allocate`, { body: { mode: 'MANUAL', allocations: [{ openItemId: open!.id, amount: '700' }] } }), /exceeds the 600.000 still open/);
    const otherItem = (await itemsOf('CUS-0002'))[0]!;
    refused(await call('demo-ar', 'POST', `/v1/receivables/receipts/${second.id}/allocate`, { body: { mode: 'MANUAL', allocations: [{ openItemId: otherItem.id, amount: '1' }] } }), /not an open invoice of this customer/);
    const allocated = ok(await call('demo-ar', 'POST', `/v1/receivables/receipts/${second.id}/allocate`, { body: { mode: 'MANUAL', allocations: [{ openItemId: open!.id, amount: '200' }] } }));
    expect(allocated).toMatchObject({ allocatedAmount: '200.000', unallocatedAmount: '300.000' });
    const aging = ok(await call('demo-auditor', 'GET', '/v1/receivables/aging?asOf=2027-02-01'));
    const row = (aging.rows as Body[]).find(r => r.customerId === cus['CUS-0002'])!;
    // The newer invoice (due 2027-01-19) has 400.000 open, 13 days late; the 300.000 left on the receipt is shown apart.
    expect(row).toMatchObject({ unapplied: '300.000', net: '100.000' });
    expect(row.buckets).toMatchObject({ CURRENT: '0.000', DAYS_1_30: '400.000', OVER_90: '0.000' });
    expect(aging.currency).toBe('OMR');
    await reconciled();
  });

  it('refuses to reverse a settled invoice (D-105); reversing the receipt releases its allocations and reopens the invoices', async () => {
    refused(await call('demo-finance', 'POST', `/v1/receivables/invoices/${older.id}/reverse`, { body: { reason: 'Billed in error' } }), /receipts allocated to it/);
    const reversed = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${receipt.id}/reverse`, { body: { reason: 'Transfer returned by the bank' } }));
    expect(reversed).toMatchObject({ status: 'REVERSED', allocatedAmount: '0.000' });
    expect(reversed.allocations.every((a: Body) => a.releasedAt)).toBe(true);
    expect(await journalLinesOf(reversed.reversalJournalId)).toEqual([
      ['1011', '0.000', '1500.000'],
      ['1020', '1500.000', '0.000']
    ]);
    const items = await itemsOf('CUS-0002');
    expect(items.map(i => [i.status, i.settledAmount])).toEqual([
      ['OPEN', '0.000'],
      ['OPEN', '200.000']
    ]);
    refused(await call('demo-finance', 'POST', `/v1/receivables/receipts/${receipt.id}/reverse`, { body: { reason: 'Again' } }), /reversed/);
    // Now the older invoice has nothing allocated and can be reversed.
    ok(await call('demo-finance', 'POST', `/v1/receivables/invoices/${older.id}/reverse`, { body: { reason: 'Billed in error' } }));
    await reconciled();
    const audit = await h.conn.db.select().from(auditLog).where(eq(auditLog.entityId, receipt.id));
    expect(audit.map(a => a.action)).toEqual(expect.arrayContaining(['CREATE', 'POST', 'ALLOCATE', 'REVERSE']));
  });

  it('cancels a draft; it never takes a number', async () => {
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: receiptBody('10') }), 201);
    const cancelled = ok(await call('demo-ar', 'POST', `/v1/receivables/receipts/${draft.id}/cancel`, { body: { reason: 'Entered twice' } }));
    expect(cancelled).toMatchObject({ status: 'CANCELLED', number: null });
    refused(await call('demo-finance', 'POST', `/v1/receivables/receipts/${draft.id}/post`), /cancelled/);
  });
});

describe('controls in the database (D-101, D-103, D-105)', () => {
  it('keeps settled amounts, allocations and posted receipts consistent even when the API is bypassed', async () => {
    const inv = await postedInvoice('CUS-0001', '2026-12-07', '100');
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: { ...receiptBody('50'), customerId: cus['CUS-0001'] } }), 201);
    const [item] = (ok(await call('demo-ar', 'GET', `/v1/receivables/open-items?customerId=${cus['CUS-0001']}`)).data as Body[]).filter(i => i.invoiceId === inv.id);
    // An allocation needs a posted receipt.
    await expect(h.conn.db.execute(sql`insert into receipt_allocations (tenant_id, company_id, receipt_id, open_item_id, amount, allocated_by, allocated_by_label) select tenant_id, company_id, id, ${item!.id}, 10, created_by, 'x' from customer_receipts where id = ${draft.id}`)).rejects.toThrow();
    const posted = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${draft.id}/post`));
    // Settled amounts follow the allocations; an item does not close by hand.
    await expect(h.conn.db.execute(sql`update ar_open_items set settled_amount = 105 where id = ${item!.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update ar_open_items set status = 'CLOSED' where id = ${item!.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update customer_receipts set allocated_amount = 50 where id = ${posted.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update customer_receipts set amount = 5000 where id = ${posted.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update customer_receipts set number = 'RCPT-HACK' where id = ${posted.id}`)).rejects.toThrow();
    const allocated = ok(await call('demo-ar', 'POST', `/v1/receivables/receipts/${posted.id}/allocate`, { body: { mode: 'OLDEST_FIRST' } }));
    await expect(h.conn.db.execute(sql`update receipt_allocations set amount = 1 where receipt_id = ${allocated.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`delete from receipt_allocations where receipt_id = ${allocated.id}`)).rejects.toThrow();
    // A receipt journal is the only voucher besides invoices allowed on AR control; a manual journal still is not.
    refused(
      await call('demo-finance', 'POST', '/v1/finance/journals', { body: { voucherType: 'GENERAL', voucherDate: '2026-12-10', postingDate: '2026-12-10', reference: 'CTL', narration: 'Manual receipt', lines: [{ accountCode: '1011', debit: '10', credit: '0' }, { accountCode: '1020', debit: '0', credit: '10' }] } }),
      /control account; it is posted only from customer invoices and receipts/
    );
    await reconciled();
  });

  it('isolates companies: receipts of HOLD-01 are invisible from IND-02', async () => {
    const list = ok(await call('demo-finance', 'GET', '/v1/receivables/receipts', { company: 'IND-02' }));
    expect(list.data).toEqual([]);
  });
});
