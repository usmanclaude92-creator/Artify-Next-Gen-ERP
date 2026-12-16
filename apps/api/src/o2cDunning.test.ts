import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { companies, customers, dunningRuns } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-18f (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-116 to D-119): dunning levels and letters, the credit hold from
// overdue invoices and customer statements, end to end. All data is the fictional demo tenant.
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
const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', url: string, opts: { company?: string; body?: unknown } = {}) => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `dun-${++n}` } : {}) },
    payload: (opts.body ?? (method !== 'GET' ? {} : undefined)) as object | undefined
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
const service = (unitPrice: string) => ({ lineType: 'SERVICE', description: 'Maintenance visit', quantity: '1', uom: 'JOB', unitPrice, taxCode: 'VAT-STD', accountCode: '4030' });

/** A released service order for the customer and its posted invoice on `date` (services are invoiced without a delivery). */
async function released(customer: string, unitPrice: string, date: string) {
  const created = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { body: { customerId: cus[customer], orderDate: date, lines: [service(unitPrice)] } }), 201);
  ok(await call('demo-sales', 'POST', `/v1/sales/orders/${created.id}/submit`));
  const so = ok(await call('demo-sales', 'POST', `/v1/sales/orders/${created.id}/release`));
  expect(so.status, JSON.stringify(so)).toBe('RELEASED');
  return so;
}
async function invoiced(so: Body, date: string) {
  const draft = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: date, lines: [{ orderLineId: so.lines[0].id, quantity: '1' }] } }), 201);
  return ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${draft.id}/post`));
}

let old: Body;
let recent: Body;
let fresh: Body;
beforeAll(async () => {
  // CUS-0002 (45 days): one invoice due 2026-08-15, one not yet due. CUS-0001 (30 days): one due 2026-11-19.
  // Orders are released before the invoices post: once an invoice is over 60 days overdue, new orders go on hold (D-118).
  const orders = [await released('CUS-0002', '1000', '2026-07-01'), await released('CUS-0002', '400', '2026-11-20'), await released('CUS-0001', '2000', '2026-10-20')];
  old = await invoiced(orders[0]!, '2026-07-01');
  fresh = await invoiced(orders[1]!, '2026-11-20');
  recent = await invoiced(orders[2]!, '2026-10-20');
});

describe('dunning runs (D-116, D-117)', () => {
  it('writes one letter per customer with overdue items, at the level of the oldest, kept as issued', async () => {
    refused(await call('demo-sales', 'POST', '/v1/receivables/dunning-runs', { body: { asOf: '2026-12-15' } }), /dunning\.run/, 403);
    refused(await call('demo-ar', 'POST', '/v1/receivables/dunning-runs', { body: { asOf: '2099-01-01' } }), /future/);
    refused(await call('demo-ar', 'POST', '/v1/receivables/dunning-runs', { body: { asOf: '2026-08-01' } }), /nothing to dun/);
    const run = ok(await call('demo-ar', 'POST', '/v1/receivables/dunning-runs', { body: { asOf: '2026-12-15' } }), 201);
    expect(run).toMatchObject({ asOf: '2026-12-15', letterCount: 2, overdueTotal: '3150.000' });
    expect(run.number).toMatch(/^DUN-2026-\d{4}$/);
    const [first, second] = run.letters as Body[];
    expect(first).toMatchObject({ customerCode: 'CUS-0002', level: 3, oldestDaysOverdue: 122, overdueAmount: '1050.000' });
    expect(first!.items).toEqual([{ invoiceNumber: old.number, dueDate: '2026-08-15', daysOverdue: 122, outstanding: '1050.000' }]);
    expect(second).toMatchObject({ customerCode: 'CUS-0001', level: 1, oldestDaysOverdue: 26, overdueAmount: '2100.000' });
    // Earlier dates give lower levels for the same items.
    const sept = ok(await call('demo-credit', 'POST', '/v1/receivables/dunning-runs', { body: { asOf: '2026-09-20' } }), 201);
    expect(sept.letters.map((l: Body) => [l.customerCode, l.level, l.oldestDaysOverdue])).toEqual([['CUS-0002', 2, 36]]);
    const list = ok(await call('demo-auditor', 'GET', '/v1/receivables/dunning-runs'));
    expect(list.data.map((r: Body) => r.number)).toEqual([sept.number, run.number]);
    await expect(h.conn.db.update(dunningRuns).set({ asOf: '2026-12-01' }).where(eq(dunningRuns.id, run.id))).rejects.toThrow();
    await expect(h.conn.db.execute(sql`DELETE FROM dunning_letters WHERE run_id = ${run.id}`)).rejects.toThrow();
  });
});

describe('credit hold from overdue invoices (D-118)', () => {
  it('puts a new order of a customer more than 60 days overdue on credit hold, whatever the limit', async () => {
    const credit = ok(await call('demo-credit', 'GET', `/v1/customers/${cus['CUS-0002']}/credit`));
    expect(credit).toMatchObject({ overdueHold: true, creditHold: false });
    expect(credit.oldestOverdueDays).toBeGreaterThan(60);
    const so = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { body: { customerId: cus['CUS-0002'], orderDate: '2026-12-15', lines: [service('10')] } }), 201);
    const sub = ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/submit`));
    expect(sub.status).toBe('ON_CREDIT_HOLD');
    expect(sub.creditCheck.reasons.join(' ')).toMatch(/days overdue \(more than 60/);
    const fine = ok(await call('demo-credit', 'GET', `/v1/customers/${cus['CUS-0001']}/credit`));
    expect(fine.overdueHold).toBe(false);
  });
});

describe('customer statements (D-119)', () => {
  it('shows the opening balance, posted movements with a running balance and reversals on their own date', async () => {
    const receipt = ok(await call('demo-ar', 'POST', '/v1/receivables/receipts', { body: { customerId: cus['CUS-0002'], receiptDate: '2026-12-10', bankAccountCode: '1011', amount: '600', reference: 'TT-DUN-1' } }), 201);
    const posted = ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${receipt.id}/post`));
    const st = ok(await call('demo-auditor', 'GET', `/v1/customers/${cus['CUS-0002']}/statement?from=2026-11-01&to=2026-12-31`));
    expect(st).toMatchObject({ customerCode: 'CUS-0002', openingBalance: '1050.000', totalDebit: '420.000', totalCredit: '600.000', closingBalance: '870.000' });
    expect(st.lines.map((l: Body) => [l.kind, l.reference, l.balance])).toEqual([
      ['INVOICE', fresh.number, '1470.000'],
      ['RECEIPT', posted.number, '870.000']
    ]);
    const all = ok(await call('demo-auditor', 'GET', `/v1/customers/${cus['CUS-0002']}/statement?from=2026-01-01&to=2026-12-31`));
    expect(all.openingBalance).toBe('0.000');
    expect(all.lines).toHaveLength(3);
    // The closing balance equals what is outstanding less the unapplied receipt.
    const outstanding = (all.openItems as Body[]).reduce((s, i) => s + Number(i.outstanding), 0);
    expect(outstanding - 600).toBeCloseTo(Number(all.closingBalance), 3);
    ok(await call('demo-finance', 'POST', `/v1/receivables/receipts/${receipt.id}/reverse`, { body: { reason: 'Bounced transfer' } }));
    const after = ok(await call('demo-auditor', 'GET', `/v1/customers/${cus['CUS-0002']}/statement?from=2026-01-01&to=2099-12-31`));
    expect(after.lines.map((l: Body) => l.kind)).toContain('RECEIPT_REVERSAL');
    expect(after.closingBalance).toBe('1470.000');
    refused(await call('demo-auditor', 'GET', `/v1/customers/${cus['CUS-0002']}/statement?from=2026-12-31&to=2026-12-01`), /start on or before/);
    void recent;
  });
});
