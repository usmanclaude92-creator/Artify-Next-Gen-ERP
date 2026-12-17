import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { companies, customers, issuedCheques, journalEntries, paymentAllocations, receivedCheques, supplierPayments, suppliers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-19f (docs/adr/0008-t19-banking-treasury-plan.md section 27, defaults D-178 to D-187): post-dated cheques received and
// issued end to end, with the database backstops. All data is the fictional demo tenant.
let h: Harness;
const cid: Record<string, string> = {};
const cus: Record<string, string> = {};
const sup: Record<string, string> = {};
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  for (const c of await h.conn.db.select().from(customers).where(eq(customers.companyId, cid['HOLD-01']!))) cus[c.code] = c.id;
  for (const s of await h.conn.db.select().from(suppliers).where(eq(suppliers.companyId, cid['HOLD-01']!))) sup[s.code] = s.id;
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t19f-${++n}` } : {}) },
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
const dbError = async (statement: Promise<unknown>) => {
  try {
    await statement;
  } catch (error) {
    const e = error as { message?: string; cause?: { message?: string } };
    return `${e.message ?? ''} ${e.cause?.message ?? ''}`;
  }
  throw new Error('the database accepted the change');
};
const rowsOf = (r: unknown) => ((r as { rows?: unknown[] }).rows ?? (r as unknown[])) as Record<string, string>[];
const isoToday = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const journalCount = async () => (await h.conn.db.select({ n: sql<number>`count(*)::int` }).from(journalEntries))[0]!.n;
const journalLinesOf = async (journalId: string) => {
  const j = ok(await call('demo-auditor', 'GET', `/v1/finance/journals/${journalId}`));
  return (j.lines as Body[]).map(l => [l.accountCode, l.debit, l.credit]);
};
const chequeBody = (over: Record<string, unknown> = {}) => ({ customerId: cus['CUS-0002'], drawerBank: 'Bank Dhofar (demo)', chequeNumber: '700001', amount: '1050', chequeDate: '2026-12-05', receivedDate: '2026-11-28', ...over });

/** A posted service invoice of 1,000.000 + 5% VAT = 1,050.000 for the customer, on `date`. */
async function postedInvoice(customer: string, date: string) {
  const created = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { body: { customerId: cus[customer], orderDate: '2026-12-01', lines: [{ lineType: 'SERVICE', description: 'Maintenance visit', quantity: '1', uom: 'JOB', unitPrice: '1000', taxCode: 'VAT-STD', accountCode: '4030' }] } }), 201);
  const so = ok(await call('demo-sales', 'POST', `/v1/sales/orders/${created.id}/submit`));
  ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/release`));
  const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: date, lines: [{ orderLineId: so.lines[0].id, quantity: '1' }] } }), 201);
  return ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/post`));
}

let operating: Body;
let cash: Body;
let held: Body;

describe('received cheques off the ledger (criterion 1, D-178, D-187)', () => {
  beforeAll(async () => {
    operating = (ok(await call('demo-auditor', 'GET', '/v1/bank-accounts')).data as Body[]).find(a => a.code === 'BA-OPER')!;
    cash = ok(await call('demo-finance', 'POST', '/v1/bank-accounts', { body: { kind: 'CASH', code: 'CA-PDC', name: 'Cash box (demo)', glAccountCode: '1015' } }), 201);
  });

  it('is recorded by a receipt.enter holder with a CHQR number and changes nothing on the ledger, aging or credit', async () => {
    const credit = ok(await call('demo-sales', 'GET', `/v1/customers/${cus['CUS-0002']}/credit`));
    const journals = await journalCount();
    expect((await call('demo-buyer', 'POST', '/v1/cheques/received', { body: chequeBody() })).status).toBe(403);
    refused(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody({ receivedDate: daysFromToday(2) }) }), /not received in the future/);
    held = ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody() }), 201);
    expect(held).toMatchObject({ status: 'HELD', number: expect.stringMatching(/^CHQR-2026-\d{4}$/), amount: '1050.000', customerCode: 'CUS-0002', receiptId: null });
    refused(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody() }), /already recorded as CHQR/);
    expect(await journalCount()).toBe(journals);
    expect(ok(await call('demo-sales', 'GET', `/v1/customers/${cus['CUS-0002']}/credit`))).toEqual(credit);
    const list = ok(await call('demo-auditor', 'GET', '/v1/cheques/received'));
    expect(list.heldByCustomer).toEqual([expect.objectContaining({ customerId: cus['CUS-0002'], count: 1, amount: '1050.000' })]);
  });

  it('is refused by the database for another currency, a non-held start, a change of its details or a delete', async () => {
    const [row] = await h.conn.db.select().from(receivedCheques).where(eq(receivedCheques.id, held.id));
    const base = { ...row!, id: undefined as unknown as string, number: 'CHQR-X', chequeNumber: 'X1' };
    expect(await dbError(h.conn.db.insert(receivedCheques).values({ ...base, currency: 'USD' }))).toMatch(/base currency/);
    expect(await dbError(h.conn.db.insert(receivedCheques).values({ ...base, status: 'DEPOSITED' }))).toMatch(/entered held/);
    expect(await dbError(h.conn.db.update(receivedCheques).set({ amount: '1' }).where(eq(receivedCheques.id, held.id)))).toMatch(/details never change/);
    expect(await dbError(h.conn.db.update(receivedCheques).set({ status: 'CLEARED' }).where(eq(receivedCheques.id, held.id)))).toMatch(/held cannot become cleared/);
    expect(await dbError(h.conn.db.delete(receivedCheques).where(eq(receivedCheques.id, held.id)))).toMatch(/never deleted/);
  });
});

describe('deposit as a customer receipt (criterion 2, D-179)', () => {
  it('is refused before the cheque date, into a cash account, and by the database without a matching draft receipt', async () => {
    const later = ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody({ chequeNumber: '700002', chequeDate: daysFromToday(5), amount: '200' }) }), 201);
    refused(await call('demo-ar', 'POST', `/v1/cheques/received/${later.id}/deposit`, { body: { bankAccountId: operating.id } }), /deposited on or after that date/);
    refused(await call('demo-ar', 'POST', `/v1/cheques/received/${held.id}/deposit`, { body: { bankAccountId: cash.id, depositDate: '2026-12-10' } }), /cash account/);
    refused(await call('demo-ar', 'POST', `/v1/cheques/received/${held.id}/deposit`, { body: { bankAccountId: operating.id, depositDate: '2026-12-04' } }), /on or after that date/);
    expect(await dbError(h.conn.db.update(receivedCheques).set({ status: 'DEPOSITED', depositBankAccountId: operating.id, depositedBy: held.createdBy, depositedAt: new Date() }).where(eq(receivedCheques.id, held.id)))).toMatch(/one draft receipt/);
  });

  it('creates one draft receipt that someone else posts: Dr bank Cr AR once with an RCPT number; a second deposit is refused', async () => {
    const deposited = ok(await call('demo-ar', 'POST', `/v1/cheques/received/${held.id}/deposit`, { body: { bankAccountId: operating.id, depositDate: '2026-12-10' } }));
    expect(deposited).toMatchObject({ status: 'DEPOSITED', depositBankAccountCode: 'BA-OPER', receiptStatus: 'DRAFT', depositedByLabel: expect.stringContaining('Huda Al-Zadjali') });
    refused(await call('demo-ar', 'POST', `/v1/cheques/received/${held.id}/deposit`, { body: { bankAccountId: operating.id, depositDate: '2026-12-10' } }), /only a held cheque/);
    const receipt = ok(await call('demo-auditor', 'GET', `/v1/receivables/receipts/${deposited.receiptId}`));
    expect(receipt).toMatchObject({ status: 'DRAFT', amount: '1050.000', receiptDate: '2026-12-10', reference: 'Cheque 700001, Bank Dhofar (demo)' });
    refused(await call('demo-ar', 'POST', `/v1/receivables/receipts/${receipt.id}/post`), /another person must post it/, 403);
    const posted = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${receipt.id}/post`));
    expect(posted.number).toMatch(/^RCPT-/);
    expect(await journalLinesOf(posted.journalId)).toEqual([
      ['1011', '1050.000', '0.000'],
      ['1020', '0.000', '1050.000']
    ]);
    held = ok(await call('demo-auditor', 'GET', `/v1/cheques/received/${held.id}`));
    expect(held).toMatchObject({ receiptStatus: 'POSTED', receiptNumber: posted.number, creditedOnStatement: false });
  });

  it('goes back to HELD when its draft receipt is cancelled', async () => {
    const c = ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody({ chequeNumber: '700003', amount: '300' }) }), 201);
    const d = ok(await call('demo-ar', 'POST', `/v1/cheques/received/${c.id}/deposit`, { body: { bankAccountId: operating.id, depositDate: '2026-12-11' } }));
    ok(await call('demo-ar', 'POST', `/v1/receivables/receipts/${d.receiptId}/cancel`, { body: { reason: 'Deposited into the wrong account' } }));
    const back = ok(await call('demo-auditor', 'GET', `/v1/cheques/received/${c.id}`));
    expect(back).toMatchObject({ status: 'HELD', receiptId: null, depositBankAccountId: null });
  });
});

describe('clearing (criterion 3, D-180)', () => {
  it('needs a posted receipt; a cleared cheque is final and cannot bounce', async () => {
    const c = ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody({ chequeNumber: '700004', amount: '120' }) }), 201);
    const d = ok(await call('demo-ar', 'POST', `/v1/cheques/received/${c.id}/deposit`, { body: { bankAccountId: operating.id, depositDate: '2026-12-11' } }));
    refused(await call('demo-finance', 'POST', `/v1/cheques/received/${c.id}/clear`), /Post the cheque's receipt/);
    expect((await call('demo-sales', 'POST', `/v1/cheques/received/${c.id}/clear`)).status).toBe(403);
    ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${d.receiptId}/post`));
    const cleared = ok(await call('demo-ar', 'POST', `/v1/cheques/received/${c.id}/clear`));
    expect(cleared).toMatchObject({ status: 'CLEARED', decidedByLabel: expect.stringContaining('Huda Al-Zadjali') });
    refused(await call('demo-finance', 'POST', `/v1/cheques/received/${c.id}/bounce`, { body: { reason: 'Refer to drawer' } }), /only a deposited cheque bounces/);
    expect(await dbError(h.conn.db.update(receivedCheques).set({ status: 'BOUNCED', reason: 'x', bounceDate: '2026-12-12' }).where(eq(receivedCheques.id, c.id)))).toMatch(/never changes again/);
  });
});

describe('bounce (criterion 4, D-181, D-182)', () => {
  let invoice: Body;
  let cheque: Body;
  let receipt: Body;
  let plain: Body;

  beforeAll(async () => {
    invoice = await postedInvoice('CUS-0001', '2026-12-02');
    cheque = ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody({ customerId: cus['CUS-0001'], chequeNumber: '900001', amount: '1050', chequeDate: '2026-12-08', drawerBank: 'Sohar International (demo)' }) }), 201);
    const d = ok(await call('demo-ar', 'POST', `/v1/cheques/received/${cheque.id}/deposit`, { body: { bankAccountId: operating.id, depositDate: '2026-12-09' } }));
    receipt = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${d.receiptId}/post`));
    receipt = ok(await call('demo-ar', 'POST', `/v1/receivables/receipts/${receipt.id}/allocate`, { body: { mode: 'OLDEST_FIRST' } }));
    const draftPlain = ok(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: { customerId: cus['CUS-0001'], receiptDate: '2026-12-12', bankAccountCode: '1011', amount: '500', reference: 'TT-PDC-1' } }), 201);
    plain = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${draftPlain.id}/post`));
    // The bank statement credits both and the reconciliation is signed off: the matches are frozen.
    const [{ balance }] = rowsOf(
      await h.conn.db.execute(sql`select coalesce(sum(l.base_debit - l.base_credit), 0)::numeric(18,3)::text as balance from journal_lines l join journal_entries e on e.id = l.entry_id join gl_accounts a on a.id = l.account_id
        where a.code = '1011' and a.company_id = ${cid['HOLD-01']} and e.status = 'POSTED' and e.posting_date < '2026-12-01'`)
    ) as [{ balance: string }];
    const opening = balance;
    const content = [
      '{1:F01DEMOBANKXXXX0000000000}{4:',
      ':20:STMT-PDC-1',
      ':25:00000000000000001011',
      ':28C:00001/001',
      `:60F:C261201OMR${opening.replace('.', ',')}`,
      ':61:2612091209C1050,000NCHKNONREF//PDC1',
      ':86:Cheque deposit 900001',
      ':61:2612121212C500,000NTRFNONREF//PDC2',
      ':86:Incoming transfer TT-PDC-1',
      `:62F:C261215OMR${(Number(opening) + 1550).toFixed(3).replace('.', ',')}`,
      '-}'
    ].join('\n');
    const statement = ok(await call('demo-finance', 'POST', '/v1/bank-statements', { body: { bankAccountId: operating.id, format: 'MT940', content } }), 201);
    const detail = ok(await call('demo-auditor', 'GET', `/v1/bank-statements/${statement.id}`));
    const open = ok(await call('demo-auditor', 'GET', `/v1/bank-accounts/${operating.id}/unmatched`));
    const bookLine = (journalId: string) => (open.bookLines as Body[]).find(l => l.journalId === journalId)!.id;
    const statementLine = (amount: string) => (detail.lines as Body[]).find(l => l.amount === amount)!.id;
    ok(await call('demo-finance', 'POST', '/v1/bank-matches', { body: { bankAccountId: operating.id, statementLineIds: [statementLine('1050.000')], journalLineIds: [bookLine(receipt.journalId)] } }), 201);
    ok(await call('demo-finance', 'POST', '/v1/bank-matches', { body: { bankAccountId: operating.id, statementLineIds: [statementLine('500.000')], journalLineIds: [bookLine(plain.journalId)] } }), 201);
    const rec = ok(await call('demo-finance', 'POST', '/v1/bank-reconciliations', { body: { statementId: statement.id } }));
    ok(await call('demo-finance', 'POST', `/v1/bank-reconciliations/${rec.id}/submit`));
    ok(await call('demo-cfo', 'POST', `/v1/bank-reconciliations/${rec.id}/sign-off`));
  });

  it('shows the statement credit without clearing the cheque', async () => {
    expect(ok(await call('demo-auditor', 'GET', `/v1/cheques/received/${cheque.id}`))).toMatchObject({ status: 'DEPOSITED', creditedOnStatement: true });
    const items = ok(await call('demo-ar', 'GET', `/v1/receivables/open-items?customerId=${cus['CUS-0001']}`)).data as Body[];
    expect(items.find(i => i.invoiceNumber === invoice.number)).toMatchObject({ outstanding: '0.000' });
  });

  it('still refuses to reverse any other matched journal (D-144)', async () => {
    refused(await call('demo-finance', 'POST', `/v1/receivables/receipts/${plain.id}/reverse`, { body: { reason: 'Test of the match rule' } }), /matched to a bank statement/);
  });

  it('reverses the matched receipt once after sign-off, reopens the invoice and puts the customer on credit hold', async () => {
    expect((await call('demo-sales', 'POST', `/v1/cheques/received/${cheque.id}/bounce`, { body: { reason: 'Refer to drawer' } })).status).toBe(403);
    const bounced = ok(await call('demo-finance', 'POST', `/v1/cheques/received/${cheque.id}/bounce`, { body: { reason: 'Refer to drawer' } }));
    expect(bounced).toMatchObject({ status: 'BOUNCED', bounceDate: isoToday(), reason: 'Refer to drawer', receiptStatus: 'REVERSED' });
    const after = ok(await call('demo-auditor', 'GET', `/v1/receivables/receipts/${receipt.id}`));
    expect(after.status).toBe('REVERSED');
    expect(await journalLinesOf(after.reversalJournalId)).toEqual([
      ['1011', '0.000', '1050.000'],
      ['1020', '1050.000', '0.000']
    ]);
    const items = ok(await call('demo-ar', 'GET', `/v1/receivables/open-items?customerId=${cus['CUS-0001']}`)).data as Body[];
    expect(items.find(i => i.invoiceNumber === invoice.number)).toMatchObject({ outstanding: '1050.000' });
    const credit = (ok(await call('demo-sales', 'GET', '/v1/customers')).data as Body[]).find(c => c.id === cus['CUS-0001']);
    expect(credit).toMatchObject({ creditHold: true, creditHoldReason: 'Cheque 900001 bounced (' + cheque.number + ')' });
    refused(await call('demo-finance', 'POST', `/v1/cheques/received/${cheque.id}/bounce`, { body: { reason: 'Again' } }), /only a deposited cheque/);
    const ok2 = ok(await call('demo-auditor', 'GET', '/v1/receivables/reconciliation'));
    expect(ok2.reconciled).toBe(true);
  });

  it('cancels a draft receipt when the cheque bounces before its receipt is posted', async () => {
    const c = ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody({ chequeNumber: '700005', amount: '75' }) }), 201);
    const d = ok(await call('demo-ar', 'POST', `/v1/cheques/received/${c.id}/deposit`, { body: { bankAccountId: operating.id, depositDate: '2026-12-11' } }));
    const b = ok(await call('demo-finance', 'POST', `/v1/cheques/received/${c.id}/bounce`, { body: { reason: 'Insufficient funds' } }));
    expect(b).toMatchObject({ status: 'BOUNCED', receiptStatus: 'CANCELLED', receiptId: d.receiptId });
  });

  it('is refused by the database when the receipt is not cancelled or reversed by commit', async () => {
    const c = ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody({ chequeNumber: '700006', amount: '80' }) }), 201);
    ok(await call('demo-ar', 'POST', `/v1/cheques/received/${c.id}/deposit`, { body: { bankAccountId: operating.id, depositDate: '2026-12-11' } }));
    const [row] = await h.conn.db.select().from(receivedCheques).where(eq(receivedCheques.id, c.id));
    expect(await dbError(h.conn.db.update(receivedCheques).set({ status: 'BOUNCED', reason: 'x', bounceDate: '2026-12-12', decidedBy: row!.createdBy, decidedAt: new Date() }).where(eq(receivedCheques.id, c.id)))).toMatch(
      /cancelled or reversed/
    );
  });
});

describe('returned and cancelled (criterion 5, D-183)', () => {
  it('closes a held cheque with a reason, optionally naming its replacement, and posts nothing', async () => {
    const journals = await journalCount();
    const a = ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody({ chequeNumber: '700007', amount: '90' }) }), 201);
    const b = ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: chequeBody({ chequeNumber: '700008', amount: '90' }) }), 201);
    refused(await call('demo-ar', 'POST', `/v1/cheques/received/${a.id}/return`, { body: { reason: 'x' } }), /at least|>=3/i);
    const returned = ok(await call('demo-ar', 'POST', `/v1/cheques/received/${a.id}/return`, { body: { reason: 'Customer replaced it', replacedById: b.id } }));
    expect(returned).toMatchObject({ status: 'RETURNED', replacedByNumber: b.number });
    const cancelled = ok(await call('demo-ar', 'POST', `/v1/cheques/received/${b.id}/cancel`, { body: { reason: 'Entered twice' } }));
    expect(cancelled.status).toBe('CANCELLED');
    refused(await call('demo-ar', 'POST', `/v1/cheques/received/${b.id}/deposit`, { body: { bankAccountId: operating.id } }), /only a held cheque/);
    expect(await journalCount()).toBe(journals);
  });
});

describe('issued post-dated cheques (criterion 6, D-184, D-185)', () => {
  let payment: Body;
  const future = daysFromToday(5);

  beforeAll(async () => {
    const po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: { supplierId: sup['SUP-0001'], orderDate: '2026-12-01', lines: [{ description: 'Office chairs', quantity: '4', unitPrice: '100', uom: 'EA', taxCode: 'VAT-STD', accountCode: '6020', costCenter: 'CC-ADM' }] } }), 201);
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { body: { note: 'ok' } }));
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
    const gr = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: '2026-12-01', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '4' }] } }), 201);
    ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${gr.id}/post`));
    const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { body: { poId: po.id, supplierInvoiceNo: 'PDC-1', invoiceDate: '2026-12-01', statedNet: '400.000', statedVat: '20.000', statedGross: '420.000', lines: [{ poLineId: po.lines[0].id, quantity: '4', unitPrice: '100' }] } }), 201);
    const inv = ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
    const item = (ok(await call('demo-auditor', 'GET', '/v1/payables/open-items')).data as Body[]).find(i => i.documentNumber === inv.number)!;
    ok(await call('demo-finance', 'POST', `/v1/bank-accounts/${operating.id}/cheque-books`, { body: { firstNumber: 5001, lastNumber: 5050 } }), 201);
    const p = ok(await call('demo-ap', 'POST', '/v1/payables/payments', { body: { supplierId: sup['SUP-0001'], bankAccountId: operating.id, paymentDate: future, method: 'CHEQUE', lines: [{ openItemId: item.id, amount: item.outstanding }] } }), 201);
    ok(await call('demo-ap', 'POST', `/v1/payables/payments/${p.id}/submit`));
    payment = ok(await call('demo-finance', 'POST', `/v1/payables/payments/${p.id}/approve`, { body: {} }));
  });

  it('refuses ordinary release before the cheque date, and issue by the enterer, the approver or without the release action', async () => {
    refused(await call('demo-cfo', 'POST', `/v1/payables/payments/${payment.id}/post`), /issue it as a post-dated cheque/);
    expect((await call('demo-ap', 'POST', `/v1/payables/payments/${payment.id}/issue-cheque`)).status).toBe(403);
    refused(await call('demo-finance', 'POST', `/v1/payables/payments/${payment.id}/issue-cheque`), /You approved this payment/, 403);
  });

  it('is issued by a signatory: the leaf is taken, nothing posts and the item stays open; the payment cannot be cancelled meanwhile', async () => {
    const journals = await journalCount();
    const issued = ok(await call('demo-cfo', 'POST', `/v1/payables/payments/${payment.id}/issue-cheque`));
    expect(issued).toMatchObject({ status: 'APPROVED', chequeNumber: '005001', chequeStatus: 'POST_DATED', journalId: null });
    expect(await journalCount()).toBe(journals);
    refused(await call('demo-cfo', 'POST', `/v1/payables/payments/${payment.id}/issue-cheque`), /already issued/);
    refused(await call('demo-finance', 'POST', `/v1/payables/payments/${payment.id}/cancel`, { body: { reason: 'Supplier asked to wait' } }), /void it before cancelling/);
    refused(await call('demo-cfo', 'POST', `/v1/payables/payments/${payment.id}/post`), /release the payment on or after that date/);
    const dateChange = await dbError(h.conn.db.update(supplierPayments).set({ paymentDate: daysFromToday(6) }).where(eq(supplierPayments.id, payment.id)));
    expect(dateChange, dateChange).toMatch(/does not change|cannot move from approved/);
    const cancel = h.conn.db.transaction(async tx => {
      await tx.update(paymentAllocations).set({ releasedAt: new Date() }).where(eq(paymentAllocations.paymentId, payment.id));
      await tx.update(supplierPayments).set({ status: 'CANCELLED' }).where(eq(supplierPayments.id, payment.id));
    });
    expect(await dbError(cancel)).toMatch(/void its post-dated cheque/);
    const due = ok(await call('demo-auditor', 'GET', '/v1/cheques/received/due?days=10'));
    expect(due.issued).toEqual([expect.objectContaining({ number: '005001', chequeDate: future, overdue: false })]);
  });

  it('is voided before release: the payment stays approved and the next issue takes a new number', async () => {
    const voided = ok(await call('demo-finance', 'POST', `/v1/payables/payments/${payment.id}/void-cheque`, { body: { reason: 'Supplier lost the cheque' } }));
    expect(voided).toMatchObject({ status: 'APPROVED', chequeNumber: '005001', chequeStatus: 'VOID' });
    const again = ok(await call('demo-cfo', 'POST', `/v1/payables/payments/${payment.id}/issue-cheque`));
    expect(again).toMatchObject({ chequeNumber: '005002', chequeStatus: 'POST_DATED' });
  });

  it('is released on or after its date: posts once and the leaf becomes ISSUED', async () => {
    // The cheque date arrives: the test moves the payment and its leaf to today (with the guards off, as the owner).
    const today = isoToday();
    await h.conn.db.transaction(async tx => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.update(supplierPayments).set({ paymentDate: today }).where(eq(supplierPayments.id, payment.id));
      await tx.update(issuedCheques).set({ chequeDate: today }).where(and(eq(issuedCheques.paymentId, payment.id), eq(issuedCheques.status, 'POST_DATED')));
    });
    const released = ok(await call('demo-cfo', 'POST', `/v1/payables/payments/${payment.id}/post`));
    expect(released).toMatchObject({ status: 'POSTED', chequeNumber: '005002', chequeStatus: 'ISSUED' });
    expect((await journalLinesOf(released.journalId)).sort()).toEqual([
      ['1011', '0.000', '420.000'],
      ['2010', '420.000', '0.000']
    ]);
    const register = ok(await call('demo-auditor', 'GET', `/v1/cheques?bankAccountId=${operating.id}`)).data as Body[];
    expect(register.filter(c => c.paymentId === payment.id).map(c => [c.number, c.status])).toEqual([
      ['005002', 'ISSUED'],
      ['005001', 'VOID']
    ]);
  });

  it('is refused by the database for a post-dated leaf on a payment that is not approved or not dated after today', async () => {
    const [leaf] = await h.conn.db.select().from(issuedCheques).where(eq(issuedCheques.chequeNumber, 5002));
    expect(await dbError(h.conn.db.update(issuedCheques).set({ status: 'POST_DATED' }).where(eq(issuedCheques.id, leaf!.id)))).toMatch(/voided only by reversing/);
    expect(await dbError(h.conn.db.insert(issuedCheques).values({ ...leaf!, id: undefined as unknown as string, chequeNumber: 5003, status: 'POST_DATED' }))).toMatch(/approved payment dated after today/);
  });
});

describe('maturity list (criterion 7, D-186)', () => {
  it('lists held cheques due within the window, overdue first', async () => {
    const due = ok(await call('demo-auditor', 'GET', '/v1/cheques/received/due?days=10'));
    const numbers = (due.received as Body[]).map(r => [r.chequeNumber, r.overdue]);
    expect(numbers).toContainEqual(['700002', false]);
    expect((due.received as Body[]).every(r => r.status === 'HELD')).toBe(true);
    expect((await call('demo-buyer', 'GET', '/v1/cheques/received/due')).status).toBe(403);
  });
});

describe('isolation (criterion 8)', () => {
  it('shows another company none of these cheques', async () => {
    const other = ok(await call('demo-cfo', 'GET', '/v1/cheques/received', { company: 'IND-02' }));
    expect(other.data).toEqual([]);
    expect((await call('demo-cfo', 'GET', `/v1/cheques/received/${held.id}`, { company: 'IND-02' })).status).toBe(404);
  });
});
