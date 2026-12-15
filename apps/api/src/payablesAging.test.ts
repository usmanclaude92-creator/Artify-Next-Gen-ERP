import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { companies, suppliers } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-17g (docs/adr/0006-t17-procure-to-pay-plan.md section 18, defaults D-85 to D-88): AP aging and the payment proposal for
// Treasury, computed from the open items and read only. Fictional data.
let h: Harness;
const cid: Record<string, string> = {};
const sup: Record<string, string> = {};
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  for (const s of await h.conn.db.select().from(suppliers).where(eq(suppliers.companyId, cid['HOLD-01']!))) sup[s.code] = s.id;
});
afterAll(async () => {
  await h.close();
});

type Body = Record<string, any> & { errors?: { message: string }[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST', url: string, body?: unknown, company = 'HOLD-01') => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[company]!, ...(method === 'POST' ? { 'idempotency-key': `t17g-${++n}` } : {}) },
    payload: (body ?? (method === 'POST' ? {} : undefined)) as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const ok = (r: { status: number; body: Body }, status = 200) => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};

const order = async (supplier: string, orderDate: string, line: Record<string, string>) => {
  const po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { supplierId: sup[supplier], orderDate, lines: [{ uom: 'EA', taxCode: 'VAT-STD', accountCode: '6020', costCenter: 'CC-ADM', ...line }] }), 201);
  ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
  ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { note: 'ok' }));
  ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
  const gr = ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { poId: po.id, receiptDate: orderDate, lines: [{ poLineId: po.lines[0].id, quantityAccepted: line.quantity }] }), 201);
  ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${gr.id}/post`));
  return po;
};
const invoice = async (po: Body, no: string, invoiceDate: string, quantity: string, unitPrice: string, net: string, vat: string, gross: string) => {
  const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { poId: po.id, supplierInvoiceNo: no, invoiceDate, statedNet: net, statedVat: vat, statedGross: gross, lines: [{ poLineId: po.lines[0].id, quantity, unitPrice }] }), 201);
  return ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
};

let invA: Body;
let invB: Body;
describe('AP aging and payment proposal (T-17g)', () => {
  it('builds documents: two OMR invoices, a credit note and a USD invoice', async () => {
    const po = await order('SUP-0001', '2026-09-01', { description: 'Office chairs', quantity: '10', unitPrice: '100' });
    invA = await invoice(po, 'AG-A', '2026-09-10', '4', '100', '400.000', '20.000', '420.000');
    invB = await invoice(po, 'AG-B', '2026-12-01', '6', '100', '600.000', '30.000', '630.000');
    expect([invA.dueDate, invB.dueDate]).toEqual(['2026-10-10', '2026-12-31']);
    const note = ok(await call('demo-ap', 'POST', '/v1/payables/credit-notes', { kind: 'CREDIT_NOTE', invoiceId: invA.id, supplierDocumentNo: 'AG-CN-1', documentDate: '2026-12-05', reason: 'One chair damaged', statedNet: '100.000', statedVat: '5.000', statedGross: '105.000', lines: [{ invoiceLineId: invA.lines[0].id, quantity: '1', netAmount: '100.000' }] }), 201);
    ok(await call('demo-cfo', 'POST', `/v1/payables/credit-notes/${note.id}/post`));
    const usd = await order('SUP-0004', '2026-11-05', { description: 'Cloud licences', quantity: '100', unitPrice: '2.5' });
    await invoice(usd, 'AG-USD', '2026-11-20', '100', '2.5', '250.00', '12.50', '262.50');
  });

  it('ages the open items by supplier and currency on a date (D-85)', async () => {
    const r = ok(await call('demo-auditor', 'GET', '/v1/payables/aging?asOf=2026-12-15'));
    expect(r.currency).toBe('OMR');
    const rows = Object.fromEntries(r.rows.map((x: Body) => [x.currency + ' ' + x.supplierName, x]));
    const omr = rows['OMR Sahil Office Supplies LLC (demo)'];
    expect(omr.buckets).toEqual({ CURRENT: '630.000', DAYS_1_30: '-105.000', DAYS_31_60: '0.000', DAYS_61_90: '420.000', OVER_90: '0.000' });
    expect(omr.total).toBe('945.000');
    const usd = rows['USD Gulf Cloud Software FZE (demo)'];
    expect(usd).toMatchObject({ total: '262.50', baseTotal: '100.931' });
    expect(usd.buckets.CURRENT).toBe('262.50');
    expect(r.baseTotal).toBe('1045.931');
    const later = ok(await call('demo-auditor', 'GET', '/v1/payables/aging?asOf=2027-01-20'));
    expect(later.baseBuckets).toEqual({ CURRENT: '0.000', DAYS_1_30: '630.000', DAYS_31_60: '-4.069', DAYS_61_90: '0.000', OVER_90: '420.000' });
  });

  it('proposes due invoices net of credit notes, per supplier and currency, never items on hold (D-86)', async () => {
    const now = ok(await call('demo-ap', 'GET', '/v1/payables/payment-proposal?payBy=2026-12-15'));
    expect(now.groups.map((g: Body) => [g.supplierName, g.currency, g.amount, g.proposed])).toEqual([['Sahil Office Supplies LLC (demo)', 'OMR', '315.000', true]]);
    expect(now.groups[0].items.map((i: Body) => i.documentType)).toEqual(['INVOICE', 'CREDIT_NOTE']);
    expect(now.totals).toEqual([{ currency: 'OMR', amount: '315.000', baseAmount: '315.000' }]);

    const yearEnd = ok(await call('demo-ap', 'GET', '/v1/payables/payment-proposal?payBy=2026-12-31'));
    expect(yearEnd.totals).toEqual([
      { currency: 'OMR', amount: '945.000', baseAmount: '945.000' },
      { currency: 'USD', amount: '262.50', baseAmount: '100.931' }
    ]);
    expect(yearEnd.baseTotal).toBe('1045.931');

    ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${invB.id}/hold`, { reason: 'Price query' }));
    const held = ok(await call('demo-ap', 'GET', '/v1/payables/payment-proposal?payBy=2026-12-31'));
    expect(held.held.map((i: Body) => i.documentNumber)).toEqual([invB.number]);
    expect(held.totals[0]).toEqual({ currency: 'OMR', amount: '315.000', baseAmount: '315.000' });

    ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${invA.id}/hold`, { reason: 'Dispute' }));
    const both = ok(await call('demo-ap', 'GET', '/v1/payables/payment-proposal?payBy=2026-12-31'));
    expect(both.groups.map((g: Body) => g.currency)).toEqual(['USD']);
    expect(both.held).toHaveLength(2);
  });

  it('stores nothing, changes nothing and keeps the reconciliation (D-87)', async () => {
    const before = ok(await call('demo-auditor', 'GET', '/v1/payables/open-items?status=OPEN')).data;
    ok(await call('demo-ap', 'GET', '/v1/payables/payment-proposal?payBy=2027-12-31'));
    expect(ok(await call('demo-auditor', 'GET', '/v1/payables/open-items?status=OPEN')).data).toEqual(before);
    const rec = ok(await call('demo-auditor', 'GET', '/v1/payables/reconciliation'));
    expect(rec.payables.reconciled).toBe(true);
  });

  it('is scoped to the active company and needs procurement access (D-88)', async () => {
    const other = Object.keys(cid).find(c => c !== 'HOLD-01')!;
    const res = await call('demo-cfo', 'GET', '/v1/payables/aging?asOf=2026-12-15', undefined, other);
    if (res.status === 200) expect(res.body.rows).toEqual([]);
    else expect(res.status).toBe(403);
    expect((await call('demo-ap', 'GET', '/v1/payables/aging?asOf=2026-13-01')).status).toBe(422);
  });
});
