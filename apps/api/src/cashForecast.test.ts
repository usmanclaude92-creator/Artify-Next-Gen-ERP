import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { forecastWeeks, weekIndex } from '@artify/domain';
import { auditLog, companies, customers, suppliers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-19h (docs/adr/0008-t19-banking-treasury-plan.md section 31, defaults D-198 to D-207): the 13-week cash-flow forecast,
// computed on request from server data. All data is the fictional demo tenant.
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
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t19h-${++n}` } : {}) },
    payload: (opts.body ?? (method === 'POST' ? {} : undefined)) as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const messages = (b: Body) => [b.title, b.detail, ...(b.errors ?? []).map(e => e.message)].join(' | ');
const ok = (r: { status: number; body: Body }, status = 200) => {
  expect(r.status, messages(r.body)).toBe(status);
  return r.body;
};
const today = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const forecast = async (who = 'demo-auditor', company = 'HOLD-01') => ok(await call(who, 'GET', '/v1/treasury/forecast', { company }));
const weekOf = (date: string) => weekIndex(forecastWeeks(today(), 13), date);
const auditCount = async () => (await h.conn.db.select({ n: sql<number>`count(*)::int` }).from(auditLog))[0]!.n;

let operating: Body;
let payable: Body;
let receivable: Body;

describe('the forecast with nothing due (criteria 1 and 2, D-198 to D-200)', () => {
  it('carries the opening balance, equal to the cash position, through 13 flat weeks', async () => {
    const position = ok(await call('demo-auditor', 'GET', '/v1/treasury/position'));
    const f = await forecast();
    expect(f).toMatchObject({ asOf: today(), currency: 'OMR', weeks: 13, opening: position.totals.book });
    expect(f.rows).toHaveLength(13);
    expect(f.rows.every((r: Body) => r.closing === position.totals.book)).toBe(true);
    expect(f.rows[0].startDate).toBe(today());
    expect(f.accounts.find((a: Body) => a.code === 'BA-OPER')).toMatchObject({ neverReconciled: true });
    expect(f.excluded.notIncluded).toContain('Payroll');
    expect(ok(await call('demo-auditor', 'GET', '/v1/treasury/forecast?weeks=4&asOf=2020-01-01'))).toMatchObject({ asOf: today(), weeks: 4 });
  });
});

describe('payables, payments, receivables and cheques (criteria 3 to 7, D-201 to D-206)', () => {
  beforeAll(async () => {
    operating = (ok(await call('demo-auditor', 'GET', '/v1/bank-accounts')).data as Body[]).find(a => a.code === 'BA-OPER')!;
    const po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { body: { supplierId: sup['SUP-0001'], orderDate: '2026-12-01', lines: [{ description: 'Office chairs', quantity: '4', unitPrice: '100', uom: 'EA', taxCode: 'VAT-STD', accountCode: '6020', costCenter: 'CC-ADM' }] } }), 201);
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { body: { note: 'ok' } }));
    ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
    const gr = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { body: { poId: po.id, receiptDate: '2026-12-01', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '4' }] } }), 201);
    ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${gr.id}/post`));
    const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { body: { poId: po.id, supplierInvoiceNo: 'FC-1', invoiceDate: '2026-12-01', statedNet: '400.000', statedVat: '20.000', statedGross: '420.000', lines: [{ poLineId: po.lines[0].id, quantity: '4', unitPrice: '100' }] } }), 201);
    const inv = ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
    payable = (ok(await call('demo-auditor', 'GET', '/v1/payables/open-items')).data as Body[]).find(i => i.documentNumber === inv.number)!;

    const created = ok(await call('demo-sales', 'POST', '/v1/sales/orders', { body: { customerId: cus['CUS-0001'], orderDate: '2026-12-01', lines: [{ lineType: 'SERVICE', description: 'Maintenance visit', quantity: '1', uom: 'JOB', unitPrice: '1000', taxCode: 'VAT-STD', accountCode: '4030' }] } }), 201);
    const so = ok(await call('demo-sales', 'POST', `/v1/sales/orders/${created.id}/submit`));
    ok(await call('demo-sales', 'POST', `/v1/sales/orders/${so.id}/release`));
    const ar = ok(await call('demo-ar', 'POST', '/v1/receivables/invoices', { body: { orderId: so.id, invoiceDate: today(), lines: [{ orderLineId: so.lines[0].id, quantity: '1' }] } }), 201);
    const posted = ok(await call('demo-ar', 'POST', `/v1/receivables/invoices/${ar.id}/post`));
    receivable = (ok(await call('demo-ar', 'GET', `/v1/receivables/open-items?customerId=${cus['CUS-0001']}`)).data as Body[]).find(i => i.invoiceNumber === posted.number || i.documentNumber === posted.number)!;
  });

  it('places the payable and the receivable in the weeks of their due dates, each figure traced to its documents', async () => {
    const f = await forecast();
    const ap = weekOf(payable.dueDate) ?? 0;
    const arWeek = weekOf(receivable.dueDate);
    expect(f.rows[ap].payables).toBe('420.000');
    expect(f.rows[ap].documents).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'PAYABLE', amount: '420.000', party: expect.any(String) })]));
    if (arWeek !== null) expect(f.rows[arWeek].receivables).toBe('1050.000');
    for (const r of f.rows as Body[]) {
      const sum = (kinds: string[]) => r.documents.filter((d: Body) => kinds.includes(d.kind)).reduce((t: number, d: Body) => t + Number(d.amount), 0).toFixed(3);
      expect(r.outflows).toBe(sum(['PAYABLE', 'PAYMENT']));
      expect(r.inflows).toBe(sum(['RECEIVABLE', 'CHEQUE']));
    }
  });

  it('counts a payment once: as a note while draft, by its date once approved, never with its item', async () => {
    const before = await auditCount();
    const p = ok(await call('demo-ap', 'POST', '/v1/payables/payments', { body: { supplierId: sup['SUP-0001'], bankAccountId: operating.id, paymentDate: daysFromToday(9), lines: [{ openItemId: payable.id, amount: '420' }] } }), 201);
    let f = await forecast();
    expect(f.excluded.unapprovedPayments).toBe('420.000');
    expect(f.totals.payables).toBe('420.000');
    ok(await call('demo-ap', 'POST', `/v1/payables/payments/${p.id}/submit`));
    ok(await call('demo-finance', 'POST', `/v1/payables/payments/${p.id}/approve`, { body: {} }));
    const writes = await auditCount();
    f = await forecast();
    expect(await auditCount()).toBe(writes);
    expect(writes).toBeGreaterThan(before);
    expect(f.totals.payables).toBe('0.000');
    expect(f.totals.payments).toBe('420.000');
    expect(f.rows[weekOf(daysFromToday(9))!].payments).toBe('420.000');
    expect(f.excluded.unapprovedPayments).toBe('0.000');
  });

  it('lets a held cheque take the place of the customer items, and flags a negative week', async () => {
    ok(await call('demo-ar', 'POST', '/v1/cheques/received', { body: { customerId: cus['CUS-0001'], drawerBank: 'Bank Muscat (demo)', chequeNumber: '881001', amount: '600', chequeDate: daysFromToday(20), receivedDate: today() } }), 201);
    const f = await forecast();
    expect(f.totals.receivables).toBe('450.000');
    expect(f.totals.cheques).toBe('600.000');
    expect(f.rows[weekOf(daysFromToday(20))!].documents).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'CHEQUE', amount: '600.000', note: 'held cheque' })]));
    expect(f.negativeWeeks).toEqual(f.rows.filter((r: Body) => Number(r.closing) < 0).map((r: Body) => r.week));
  });
});

describe('access and isolation (criterion 8, D-207)', () => {
  it('needs treasury view and shows another company none of it', async () => {
    expect((await call('demo-buyer', 'GET', '/v1/treasury/forecast')).status).toBe(403);
    const other = await forecast('demo-cfo', 'IND-02');
    expect(other.rows.every((r: Body) => r.documents.length === 0)).toBe(true);
    expect(other.totals).toMatchObject({ payables: '0.000', payments: '0.000', receivables: '0.000', cheques: '0.000' });
  });
});
