import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { auditLog, companies, customers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-18d (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-106 to D-110): customer credit notes against posted invoices,
// returned goods and the application of credits, end to end. All data is the fictional demo tenant.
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `scn-${++n}` } : {}) },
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


const goods = { lineType: 'GOODS', description: 'Display shelving units', quantity: '100', uom: 'EA', unitPrice: '80', discountPercent: '10', taxCode: 'VAT-STD', accountCode: '4020' };
const service = (unitPrice: string) => ({ lineType: 'SERVICE', description: 'Maintenance visit', quantity: '1', uom: 'JOB', unitPrice, taxCode: 'VAT-STD', accountCode: '4030' });

async function releasedOrder(customer: string, lines: unknown[]) {
  const created = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { body: { customerId: cus[customer], orderDate: '2026-12-01', lines } }), 201);
  const so = ok(await call('demo-sales', 'POST', `/v1/sales/orders/${created.id}/submit`));
  return ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/release`));
}
async function postedInvoice(so: Body, quantity: string, date = '2026-12-05') {
  const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: date, lines: [{ orderLineId: so.lines[0].id, quantity }] } }), 201);
  return ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/post`));
}
const itemOf = async (invoiceId: string) => (ok(await call('demo-ar', 'GET', '/v1/receivables/open-items')).data as Body[]).find(i => i.invoiceId === invoiceId)!;
const orderLine = async (soId: string) => ok(await call('demo-sales', 'GET', `/v1/sales/orders/${soId}`)).lines[0] as Body;

describe('credit notes against a posted invoice (D-106 to D-108)', () => {
  let so: Body;
  let inv: Body;
  let note: Body;
  beforeAll(async () => {
    so = await releasedOrder('CUS-0001', [goods]);
    const d = ok(await call('demo-dispatch', 'POST', '/v1/sales/deliveries', { body: { orderId: so.id, deliveryDate: '2026-12-03', lines: [{ orderLineId: so.lines[0].id, quantity: '60' }] } }), 201);
    ok(await call('demo-dispatch', 'POST', `/v1/sales/deliveries/${d.id}/post`));
    inv = await postedInvoice(so, '60');
    expect(inv.grossTotal).toBe('4536.000');
  });

  it('credits returned goods at the invoice price and VAT, posted by another person, applied to the invoice', async () => {
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/credit-notes', { body: { invoiceId: inv.id, creditDate: '2026-12-08', reason: 'Ten units returned damaged', lines: [{ invoiceLineId: inv.lines[0].id, quantity: '10', goodsReturned: true }] } }), 201);
    expect(draft).toMatchObject({ number: null, status: 'DRAFT', netTotal: '720.000', vatTotal: '36.000', grossTotal: '756.000', invoiceNumber: inv.number });
    refused(await call('demo-ar', 'POST', `/v1/receivables/credit-notes/${draft.id}/post`), /another person must post it/, 403);
    expect((await call('demo-sales', 'POST', `/v1/receivables/credit-notes/${draft.id}/post`)).status).toBe(403);
    note = ok(await call('demo-finance', 'POST', `/v1/receivables/credit-notes/${draft.id}/post`));
    expect(note.number).toMatch(/^SCN-/);
    expect(note).toMatchObject({ status: 'POSTED', allocatedAmount: '756.000', unallocatedAmount: '0.000' });
    expect(await journalLinesOf(note.journalId)).toEqual([
      ['1020', '0.000', '756.000'],
      ['4020', '720.000', '0.000'],
      ['2020', '36.000', '0.000']
    ]);
    expect(await itemOf(inv.id)).toMatchObject({ status: 'OPEN', settledAmount: '756.000', outstanding: '3780.000' });
    // The ten units are off the order: 50 delivered and 50 invoiced.
    expect(await orderLine(so.id)).toMatchObject({ deliveredQty: '50.000', invoicedQty: '50.000' });
    const again = ok(await call('demo-finance', 'POST', `/v1/receivables/credit-notes/${draft.id}/post`));
    expect(again.journalId).toBe(note.journalId);
    await reconciled();
  });

  it('refuses crediting more than invoiced and not yet credited, and returning a service', async () => {
    refused(await call('demo-ar', 'POST', '/v1/receivables/credit-notes', { body: { invoiceId: inv.id, creditDate: '2026-12-08', reason: 'Too much', lines: [{ invoiceLineId: inv.lines[0].id, quantity: '51' }] } }), /exceeds the 50.000 of invoice line 1 not yet credited/);
    const svcOrder = await releasedOrder('CUS-0001', [service('100')]);
    const svc = await postedInvoice(svcOrder, '1');
    refused(await call('demo-ar', 'POST', '/v1/receivables/credit-notes', { body: { invoiceId: svc.id, creditDate: '2026-12-08', reason: 'Return', lines: [{ invoiceLineId: svc.lines[0].id, quantity: '1', goodsReturned: true }] } }), /only goods can be returned/);
  });

  it('refuses reversing a credited invoice; reversing the credit note puts goods and balance back', async () => {
    refused(await call('demo-finance', 'POST', `/v1/receivables/invoices/${inv.id}/reverse`, { body: { reason: 'Billed in error' } }), /credit notes|receipts allocated/);
    const reversed = ok(await call('demo-finance', 'POST', `/v1/receivables/credit-notes/${note.id}/reverse`, { body: { reason: 'Return rejected on inspection' } }));
    expect(reversed).toMatchObject({ status: 'REVERSED', allocatedAmount: '0.000' });
    expect(await journalLinesOf(reversed.reversalJournalId)).toEqual([
      ['1020', '756.000', '0.000'],
      ['4020', '0.000', '720.000'],
      ['2020', '0.000', '36.000']
    ]);
    expect(await itemOf(inv.id)).toMatchObject({ settledAmount: '0.000', outstanding: '4536.000' });
    expect(await orderLine(so.id)).toMatchObject({ deliveredQty: '60.000', invoicedQty: '60.000' });
    ok(await call('demo-finance', 'POST', `/v1/receivables/invoices/${inv.id}/reverse`, { body: { reason: 'Billed in error' } }));
    await reconciled();
  });
});

describe('a credit on a paid invoice stays with the customer (D-107)', () => {
  it('leaves the credit unapplied, shows it in aging, and applies it to another invoice', async () => {
    const paid = await postedInvoice(await releasedOrder('CUS-0002', [service('1000')]), '1');
    const receipt = ok(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: { customerId: cus['CUS-0002'], receiptDate: '2026-12-10', bankAccountCode: '1011', amount: '1050' } }), 201);
    ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${receipt.id}/post`));
    ok(await call('demo-ar', 'POST', `/v1/receivables/receipts/${receipt.id}/allocate`, { body: { mode: 'OLDEST_FIRST' } }));
    expect(await itemOf(paid.id)).toMatchObject({ status: 'CLOSED' });
    const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/credit-notes', { body: { invoiceId: paid.id, creditDate: '2026-12-11', reason: 'Visit shortened by half', lines: [{ invoiceLineId: paid.lines[0].id, quantity: '0.5' }] } }), 201);
    const note = ok(await call('demo-finance', 'POST', `/v1/receivables/credit-notes/${draft.id}/post`));
    expect(note).toMatchObject({ grossTotal: '525.000', allocatedAmount: '0.000', unallocatedAmount: '525.000' });
    const r1 = await reconciled();
    expect(r1.unappliedCash).toBe('525.000');
    const aging = ok(await call('demo-auditor', 'GET', '/v1/receivables/aging?asOf=2026-12-15'));
    expect((aging.rows as Body[]).find(r => r.customerId === cus['CUS-0002'])).toMatchObject({ unapplied: '525.000', net: '-525.000' });
    const next = await postedInvoice(await releasedOrder('CUS-0002', [service('400')]), '1', '2026-12-12');
    const applied = ok(await call('demo-ar', 'POST', `/v1/receivables/credit-notes/${note.id}/allocate`, { body: { mode: 'OLDEST_FIRST' } }));
    expect(applied).toMatchObject({ allocatedAmount: '420.000', unallocatedAmount: '105.000' });
    expect(await itemOf(next.id)).toMatchObject({ status: 'CLOSED', settledAmount: '420.000' });
    // The paid invoice cannot be reversed while a credit note against it stands.
    refused(await call('demo-finance', 'POST', `/v1/receivables/invoices/${paid.id}/reverse`, { body: { reason: 'Wrong' } }), /credit notes|receipts allocated/);
    await reconciled();
  });
});

describe('controls in the database (D-106, D-110)', () => {
  it('keeps posted credit notes and their lines immutable and refuses settling them by hand', async () => {
    const [cn] = (await h.conn.db.execute(sql`select id, invoice_id from customer_credit_notes where status = 'POSTED' limit 1`)).rows as { id: string; invoice_id: string }[];
    await expect(h.conn.db.execute(sql`update customer_credit_notes set gross_total = 1, net_total = 1, vat_total = 0 where id = ${cn!.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update customer_credit_notes set number = 'SCN-HACK' where id = ${cn!.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`delete from customer_credit_note_lines where credit_note_id = ${cn!.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`delete from customer_credit_notes where id = ${cn!.id}`)).rejects.toThrow();
    await expect(h.conn.db.execute(sql`update customer_credit_notes set allocated_amount = 0 where id = ${cn!.id} and allocated_amount > 0`)).rejects.toThrow();
    const audit = await h.conn.db.select().from(auditLog).where(eq(auditLog.entityId, cn!.id));
    expect(audit.map(a => a.action)).toEqual(expect.arrayContaining(['CREATE', 'POST']));
  });

  it('isolates companies', async () => {
    expect(ok(await call('demo-finance', 'GET', '/v1/receivables/credit-notes', { company: 'IND-02' })).data).toEqual([]);
  });
});
