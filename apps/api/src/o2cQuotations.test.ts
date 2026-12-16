import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { approvalRequests, companies, customers, salesQuotations } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-18e (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-111 to D-115): sales quotations with validity, discount, one
// approval and conversion into a draft sales order, end to end. All data is the fictional demo tenant.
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `quo-${++n}` } : {}) },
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
const goods = { lineType: 'GOODS', description: 'Display shelving units', quantity: '100', uom: 'EA', unitPrice: '80', discountPercent: '12.5', taxCode: 'VAT-STD', accountCode: '4020' };
const service = { lineType: 'SERVICE', description: 'Installation', quantity: '1', uom: 'JOB', unitPrice: '500', taxCode: 'VAT-STD', accountCode: '4030' };
const quote = (extra: Record<string, unknown> = {}) => ({ customerId: cus['CUS-0001'], quoteDate: '2026-12-10', customerReference: 'RFQ-77', lines: [goods, service], ...extra });

describe('quotations: pricing, validity and approval (D-111, D-112, D-114)', () => {
  it('prices lines like an order, defaults validity to 30 days and records the largest discount', async () => {
    const q = ok(await call('demo-sales', 'POST', '/v1/sales/quotations', { body: quote() }), 201);
    expect(q).toMatchObject({ status: 'DRAFT', validUntil: '2027-01-09', netTotal: '7500.000', vatTotal: '375.000', grossTotal: '7875.000', maxDiscountPercent: '12.5000', expired: false });
    expect(q.number).toMatch(/^QUO-2026-\d{4}$/);
    expect(q.lines.map((l: Body) => l.netAmount)).toEqual(['7000.000', '500.000']);
  });

  it('refuses a validity before the date or beyond 90 days, and roles without quote.create', async () => {
    refused(await call('demo-sales', 'POST', '/v1/sales/quotations', { body: quote({ validUntil: '2026-12-09' }) }), /expire before its own date/);
    refused(await call('demo-sales', 'POST', '/v1/sales/quotations', { body: quote({ validUntil: '2027-03-11' }) }), /at most 90 days/);
    refused(await call('demo-ar', 'POST', '/v1/sales/quotations', { body: quote() }), /quote\.create/, 403);
    refused(await call('demo-sales', 'POST', '/v1/sales/quotations', { body: quote({ customerId: cus['CUS-0001'], lines: [{ ...goods, discountPercent: '101' }] }) }), /at most 100 percent/);
  });

  it('needs one approval by someone else with quote.approve and a limit; rejection returns it to draft', async () => {
    const q = ok(await call('demo-sales', 'POST', '/v1/sales/quotations', { body: quote() }), 201);
    refused(await call('demo-finance', 'POST', `/v1/sales/quotations/${q.id}/submit`), /quote\.create/, 403);
    const sub = ok(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/submit`));
    expect(sub.status).toBe('SUBMITTED');
    const [req] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.id, sub.approvalRequestId));
    expect(req).toMatchObject({ documentType: 'sales_quotation', amount: '7875.000', status: 'PENDING' });
    expect(req!.description).toContain('largest discount 12.5%');
    refused(await call('demo-sales', 'PATCH', `/v1/sales/quotations/${q.id}`, { body: quote() }), /only a draft/);
    refused(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/approve`), /quote\.approve/, 403);
    refused(await call('demo-credit', 'POST', `/v1/sales/quotations/${q.id}/approve`), /quote\.approve/, 403);
    // The generic approvals route refuses the type: it is decided on the quotation.
    refused(await call('demo-finance', 'POST', `/v1/approvals/${sub.approvalRequestId}/approve`, { body: {} }), /decided on the document/, 409);
    const rej = ok(await call('demo-finance', 'POST', `/v1/sales/quotations/${q.id}/reject`, { body: { note: 'Discount too deep' } }));
    expect(rej).toMatchObject({ status: 'DRAFT', approvalRequestId: null });
    const edited = ok(await call('demo-sales', 'PATCH', `/v1/sales/quotations/${q.id}`, { body: quote({ lines: [{ ...goods, discountPercent: '5' }] }) }));
    expect(edited).toMatchObject({ grossTotal: '7980.000', maxDiscountPercent: '5.0000' });
    ok(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/submit`));
    const app = ok(await call('demo-finance', 'POST', `/v1/sales/quotations/${q.id}/approve`, { body: { note: 'OK' } }));
    expect(app).toMatchObject({ status: 'APPROVED', approvedByLabel: expect.stringContaining('Zaid') });
  });

  it('refuses to submit an expired quotation', async () => {
    const q = ok(await call('demo-sales', 'POST', '/v1/sales/quotations', { body: quote({ quoteDate: '2026-09-01', validUntil: '2026-09-30' }) }), 201);
    expect(q.expired).toBe(true);
    refused(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/submit`), /expired on 2026-09-30/);
  });
});

describe('conversion into a draft sales order (D-113)', () => {
  let q: Body;
  beforeAll(async () => {
    q = ok(await call('demo-sales', 'POST', '/v1/sales/quotations', { body: quote({ validUntil: '2027-02-28' }) }), 201);
  });

  it('converts only an approved quotation, within its validity, whole, at the quoted prices', async () => {
    refused(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/convert`, { body: { orderDate: '2026-12-12' } }), /only an approved quotation/);
    ok(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/sales/quotations/${q.id}/approve`, { body: {} }));
    refused(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/convert`, { body: { orderDate: '2027-03-01' } }), /expired on 2027-02-28/);
    refused(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/convert`, { body: { orderDate: '2026-12-09' } }), /before the quotation/);
    const r = ok(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/convert`, { body: { orderDate: '2026-12-12' } }));
    expect(r.quotation).toMatchObject({ status: 'CONVERTED', orderId: r.salesOrder.id });
    expect(r.salesOrder).toMatchObject({ status: 'DRAFT', customerReference: 'RFQ-77', grossTotal: q.grossTotal, netTotal: q.netTotal, orderDate: '2026-12-12' });
    expect(r.salesOrder.notes).toContain(q.number);
    expect(r.salesOrder.lines.map((l: Body) => [l.description, l.discountPercent, l.netAmount])).toEqual(q.lines.map((l: Body) => [l.description, l.discountPercent, l.netAmount]));
    // The order then goes through its own credit check.
    const sub = ok(await call('demo-sales', 'POST', `/v1/sales/orders/${r.salesOrder.id}/submit`));
    expect(sub.status).toBe('APPROVED');
    refused(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/convert`, { body: { orderDate: '2026-12-12' } }), /only an approved quotation/);
    refused(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/cancel`, { body: { reason: 'Too late' } }), /already converted/);
  });

  it('cancels a quotation: its creator or an approver; an open request is cancelled with it', async () => {
    const other = ok(await call('demo-sales', 'POST', '/v1/sales/quotations', { body: quote() }), 201);
    const sub = ok(await call('demo-sales', 'POST', `/v1/sales/quotations/${other.id}/submit`));
    refused(await call('demo-auditor', 'POST', `/v1/sales/quotations/${other.id}/cancel`, { body: { reason: 'Not mine' } }), /quote\.create/, 403);
    const c = ok(await call('demo-finance', 'POST', `/v1/sales/quotations/${other.id}/cancel`, { body: { reason: 'Customer declined' } }));
    expect(c).toMatchObject({ status: 'CANCELLED', cancelReason: 'Customer declined' });
    const [req] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.id, sub.approvalRequestId));
    expect(req!.status).toBe('CANCELLED');
  });
});

describe('database guards (D-112 to D-114)', () => {
  it('refuses approval without an approved request, edits after draft and conversion past validity, even bypassing the API', async () => {
    const q = ok(await call('demo-sales', 'POST', '/v1/sales/quotations', { body: quote() }), 201);
    ok(await call('demo-sales', 'POST', `/v1/sales/quotations/${q.id}/submit`));
    await expect(h.conn.db.update(salesQuotations).set({ status: 'APPROVED' }).where(eq(salesQuotations.id, q.id))).rejects.toThrow();
    await expect(h.conn.db.update(salesQuotations).set({ grossTotal: '1.000', netTotal: '1.000', vatTotal: '0' }).where(eq(salesQuotations.id, q.id))).rejects.toThrow();
    await expect(h.conn.db.execute(sql`UPDATE sales_quotations SET valid_until = quote_date + 91 WHERE id = ${q.id}`)).rejects.toThrow();
    const lists = await h.conn.db.execute(sql`SELECT count(*)::int AS n FROM sales_quotation_lines WHERE quotation_id = ${q.id}`);
    expect((lists.rows[0] as { n: number }).n).toBe(2);
    await expect(h.conn.db.execute(sql`DELETE FROM sales_quotation_lines WHERE quotation_id = ${q.id}`)).rejects.toThrow();
  });
});
