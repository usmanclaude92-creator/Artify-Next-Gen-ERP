import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { withRls } from './db/rls.ts';
import { auditLog, companies, purchaseOrderLines, suppliers, tenants, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-17e (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-68 to D-75): partial and multiple receipts and invoices,
// service confirmations, receipt inspection and closing orders, with the AP and GR/IR reconciliations holding. Fictional data.
let h: Harness;
const cid: Record<string, string> = {};
let supplierId = '';
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  supplierId = (await h.conn.db.select().from(suppliers).where(eq(suppliers.companyId, cid['HOLD-01']!))).find(s => s.code === 'SUP-0001')!.id;
});
afterAll(async () => {
  await h.close();
});

type Body = Record<string, any> & { errors?: { message: string }[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST', url: string, body?: unknown) => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid['HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': `t17e-${++n}` } : {}) },
    payload: (body ?? (method === 'POST' ? {} : undefined)) as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const messages = (b: Body) => [b.detail, ...(b.errors ?? []).map(e => e.message)].join(' | ');
const ok = (r: { status: number; body: Body }, status = 200) => {
  expect(r.status, messages(r.body)).toBe(status);
  return r.body;
};
const refused = (r: { status: number; body: Body }, pattern: RegExp, status = 422) => {
  expect(r.status, messages(r.body)).toBe(status);
  expect(messages(r.body)).toMatch(pattern);
};
const journalLines = async (journalId: string) => ((await call('demo-auditor', 'GET', `/v1/finance/journals/${journalId}`)).body.lines as Body[]).map(l => [l.accountCode, l.debit, l.credit]);
const reconciled = async () => {
  const r = ok(await call('demo-auditor', 'GET', '/v1/payables/reconciliation'));
  expect(r.payables.reconciled, JSON.stringify(r.payables)).toBe(true);
  expect(r.goodsReceivedNotInvoiced.reconciled, JSON.stringify(r.goodsReceivedNotInvoiced)).toBe(true);
};
const dbError = async (p: Promise<unknown>) => {
  const e = (await p.then(() => null, (err: unknown) => err)) as { message?: string; cause?: { message?: string } } | null;
  return e ? `${e.cause?.message ?? ''} ${e.message ?? ''}` : 'no error';
};
const poLine = async (id: string) => (await h.conn.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.id, id)))[0]!;

async function issuedOrder(lines: Record<string, unknown>[]) {
  const po = ok(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { supplierId, orderDate: '2026-12-01', lines }), 201);
  ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/submit`));
  ok(await call('demo-finance', 'POST', `/v1/procurement/purchase-orders/${po.id}/approve`, { note: 'ok' }));
  return ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`));
}
const receive = async (po: Body, quantity: string, opts: { line?: number; rejected?: string; date?: string } = {}) =>
  ok(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { poId: po.id, receiptDate: opts.date ?? '2026-12-05', lines: [{ poLineId: po.lines[opts.line ?? 0].id, quantityAccepted: quantity, ...(opts.rejected ? { quantityRejected: opts.rejected } : {}) }] }), 201);
const invoice = async (po: Body, no: string, quantity: string, unitPrice: string, net: string, vat: string, gross: string) => {
  const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { poId: po.id, supplierInvoiceNo: no, invoiceDate: '2026-12-08', statedNet: net, statedVat: vat, statedGross: gross, lines: [{ poLineId: po.lines[0].id, quantity, unitPrice }] }), 201);
  return ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
};
const paper = { description: 'Printer paper, boxes', quantity: '3', uom: 'BOX', unitPrice: '3.3335', taxCode: 'VAT-STD', accountCode: '6020', costCenter: 'CC-ADM' };

describe('partial and multiple receipts and invoices (D-70)', () => {
  let po: Body;
  it('receives an order in three parts and refuses anything beyond the ordered quantity', async () => {
    po = await issuedOrder([paper]);
    for (const q of ['1', '1']) ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${(await receive(po, q)).id}/post`));
    const over = await receive(po, '2');
    refused(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${over.id}/post`), /2.000 accepted is more than the 1.000 still open/);
    expect(ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${over.id}/cancel`, { reason: 'Keyed wrongly' })).status).toBe('CANCELLED');
    const last = ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${(await receive(po, '1')).id}/post`));
    expect(last.lines[0].value).toBe('3.334');
    expect(await poLine(po.lines[0].id)).toMatchObject({ receivedQty: '3.000', receivedValue: '10.002' });
    await reconciled();
  });

  it('invoices in two parts; the last invoice clears the exact remainder of GR/IR', async () => {
    const first = await invoice(po, 'SI-T17E-1', '1', '3.3335', '3.334', '0.167', '3.501');
    expect(first.lines[0].clearing).toBe('3.334');
    const second = await invoice(po, 'SI-T17E-2', '2', '3.3335', '6.667', '0.333', '7.000');
    expect(second.lines[0].clearing).toBe('6.668');
    expect(await poLine(po.lines[0].id)).toMatchObject({ invoicedQty: '3.000', clearedValue: '10.002' });
    await reconciled();
  });
});

describe('service lines are confirmed, not delivered (D-68, D-69)', () => {
  const consulting = { description: 'ERP consulting, days', quantity: '10', uom: 'DAY', unitPrice: '150', taxCode: 'VAT-STD', accountCode: '6040', costCenter: 'CC-ADM', lineType: 'SERVICE' };
  it('refuses inspection on a service line', async () => {
    refused(await call('demo-buyer', 'POST', '/v1/procurement/purchase-orders', { supplierId, orderDate: '2026-12-01', lines: [{ ...consulting, inspectionRequired: true }] }), /inspection applies to goods only/);
  });

  it('confirms 4 of 10 days without a rejected quantity and invoices them with the same three-way match', async () => {
    const po = await issuedOrder([consulting]);
    expect(po.lines[0]).toMatchObject({ lineType: 'SERVICE', inspectionRequired: false });
    refused(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { poId: po.id, receiptDate: '2026-12-05', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '4', quantityRejected: '1' }] }), /no rejected quantity/);
    const draft = await receive(po, '4');
    expect(draft.lines[0]).toMatchObject({ lineType: 'SERVICE', inspection: 'NOT_REQUIRED' });
    const posted = ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${draft.id}/post`));
    expect(await journalLines(posted.journalId)).toEqual([
      ['6040', '600.000', '0.000'],
      ['2015', '0.000', '600.000']
    ]);
    // No invoice beyond what was confirmed without an override (two-way matching stays off, P-4 open).
    const draftInv = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { poId: po.id, supplierInvoiceNo: 'SI-SVC-1', invoiceDate: '2026-12-08', statedNet: '900.000', statedVat: '45.000', statedGross: '945.000', lines: [{ poLineId: po.lines[0].id, quantity: '6', unitPrice: '150' }] }), 201);
    expect((await call('demo-ap', 'POST', `/v1/payables/invoices/${draftInv.id}/post`)).body.code).toBe('match_exception');
    ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draftInv.id}/cancel`, { reason: 'Wait for confirmation' }));
    await invoice(po, 'SI-SVC-2', '4', '150', '600.000', '30.000', '630.000');
    await reconciled();
  });
});

describe('receipt inspection (D-71, D-72)', () => {
  let po: Body;
  let draft: Body;
  it('keeps an inspected line pending until someone other than the receiver inspects it', async () => {
    po = await issuedOrder([{ ...paper, quantity: '50', unitPrice: '10', inspectionRequired: true }]);
    draft = await receive(po, '50');
    expect(draft.lines[0]).toMatchObject({ inspection: 'PENDING', quantityAccepted: '50.000' });
    refused(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${draft.id}/post`), /pending inspection/);
    const line = draft.lines[0].id;
    const own = await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${draft.id}/inspect`, { lines: [{ lineId: line, quantityAccepted: '45', quantityRejected: '5' }] });
    expect(own.status).toBe(403);
    expect(own.body.code).toBe('segregation_of_duties');
    expect((await call('demo-ap', 'POST', `/v1/procurement/goods-receipts/${draft.id}/inspect`, { lines: [{ lineId: line, quantityAccepted: '45', quantityRejected: '5' }] })).status).toBe(403);
    refused(await call('demo-cfo', 'POST', `/v1/procurement/goods-receipts/${draft.id}/inspect`, { lines: [{ lineId: line, quantityAccepted: '45', quantityRejected: '4' }] }), /must equal the 50.000 delivered/);
  });

  it('refuses at the database an inspection by the receiver or one that changes the delivered quantity', async () => {
    const demo = (await h.conn.db.select().from(tenants).where(eq(tenants.code, 'demo')))[0]!;
    const khalid = (await h.conn.db.select().from(users).where(eq(users.subject, 'demo-receiver')))[0]!;
    const nasser = (await h.conn.db.select().from(users).where(eq(users.subject, 'demo-cfo')))[0]!;
    const attempt = (userId: string, accepted: string) =>
      withRls(h.conn.db, { tenantId: demo.id, userId, isTenantAdmin: false, companyIds: [cid['HOLD-01']!], companyId: cid['HOLD-01']! }, tx =>
        tx.execute(sql`update goods_receipt_lines set quantity_accepted = ${accepted}, quantity_rejected = 5, inspection = 'INSPECTED', inspected_by = ${userId}, inspected_at = now() where id = ${draft.lines[0].id}`)
      );
    expect(await dbError(attempt(khalid.id, '45'))).toMatch(/inspector must not be the person who recorded/);
    expect(await dbError(attempt(nasser.id, '50'))).toMatch(/cannot change it/);
  });

  it('posts only the accepted quantity once inspected, and inspects only once', async () => {
    const inspected = ok(await call('demo-cfo', 'POST', `/v1/procurement/goods-receipts/${draft.id}/inspect`, { lines: [{ lineId: draft.lines[0].id, quantityAccepted: '45', quantityRejected: '5', note: '5 boxes crushed' }] }));
    expect(inspected.lines[0]).toMatchObject({ inspection: 'INSPECTED', quantityAccepted: '45.000', quantityRejected: '5.000', inspectionNote: '5 boxes crushed', inspectedByLabel: expect.any(String) });
    refused(await call('demo-cfo', 'POST', `/v1/procurement/goods-receipts/${draft.id}/inspect`, { lines: [{ lineId: draft.lines[0].id, quantityAccepted: '50', quantityRejected: '0' }] }), /already been inspected/);
    const posted = ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${draft.id}/post`));
    expect(posted.lines[0].value).toBe('450.000');
    expect(await poLine(po.lines[0].id)).toMatchObject({ receivedQty: '45.000' });
    const audit = await h.conn.db.select().from(auditLog).where(eq(auditLog.entityId, draft.id));
    expect(audit.map(a => a.action)).toEqual(expect.arrayContaining(['CREATE', 'INSPECT', 'POST']));
    await reconciled();
  });
});

describe('closing an order (D-73 to D-75)', () => {
  let po: Body;
  let inv: Body;
  it('refuses while GR/IR is not cleared or a draft is open, and refuses people without po.issue', async () => {
    po = await issuedOrder([{ ...paper, quantity: '10', unitPrice: '10' }]);
    ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${(await receive(po, '6')).id}/post`));
    refused(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/close`, { reason: 'Supplier cannot deliver the rest' }), /6.000 received but 0.000 invoiced/);
    const draft = ok(await call('demo-ap', 'POST', '/v1/payables/invoices', { poId: po.id, supplierInvoiceNo: 'SI-CLOSE-1', invoiceDate: '2026-12-08', statedNet: '60.000', statedVat: '3.000', statedGross: '63.000', lines: [{ poLineId: po.lines[0].id, quantity: '6', unitPrice: '10' }] }), 201);
    refused(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/close`, { reason: 'Supplier cannot deliver the rest' }), /Draft documents are open/);
    inv = ok(await call('demo-ap', 'POST', `/v1/payables/invoices/${draft.id}/post`));
    expect((await call('demo-receiver', 'POST', `/v1/procurement/purchase-orders/${po.id}/close`, { reason: 'Supplier cannot deliver the rest' })).status).toBe(403);
  });

  it('closes once everything received is invoiced, short-closing the 4 never delivered', async () => {
    const closed = ok(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/close`, { reason: 'Supplier cannot deliver the rest' }));
    expect(closed).toMatchObject({ status: 'CLOSED', closeReason: 'Supplier cannot deliver the rest', closedByLabel: expect.any(String), closedAt: expect.any(String) });
    const [audit] = await h.conn.db.select().from(auditLog).where(sql`${auditLog.entityId} = ${po.id} and ${auditLog.action} = 'CLOSE'`);
    expect(audit!.after).toMatchObject({ shortClosed: [{ lineNo: 1, quantity: '4.000' }] });
    refused(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/close`, { reason: 'Again please' }), /only an issued order can be closed/);
    refused(await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/cancel`, { reason: 'Cancel it' }), /already closed/);
  });

  it('is final: no receipt, invoice, return, note or reversal against a closed order', async () => {
    refused(await call('demo-receiver', 'POST', '/v1/procurement/goods-receipts', { poId: po.id, receiptDate: '2026-12-09', lines: [{ poLineId: po.lines[0].id, quantityAccepted: '1' }] }), /closed/);
    refused(await call('demo-ap', 'POST', '/v1/payables/invoices', { poId: po.id, supplierInvoiceNo: 'SI-CLOSE-2', invoiceDate: '2026-12-09', statedNet: '10.000', statedVat: '0.500', statedGross: '10.500', lines: [{ poLineId: po.lines[0].id, quantity: '1', unitPrice: '10' }] }), /closed/);
    refused(await call('demo-cfo', 'POST', `/v1/payables/invoices/${inv.id}/reverse`, { reason: 'Wrong invoice' }), /closed/);
    const receipts = ok(await call('demo-auditor', 'GET', `/v1/procurement/goods-receipts?poId=${po.id}`)).data as Body[];
    refused(await call('demo-receiver', 'POST', '/v1/procurement/returns', { receiptId: receipts[0]!.id, returnDate: '2026-12-10', reason: 'Damaged', lines: [{ receiptLineId: receipts[0]!.lines[0].id, quantity: '1' }] }), /closed/);
    refused(
      await call('demo-ap', 'POST', '/v1/payables/credit-notes', { kind: 'CREDIT_NOTE', invoiceId: inv.id, supplierDocumentNo: 'CN-CLOSE-1', documentDate: '2026-12-12', reason: 'Price credit', statedNet: '1.000', statedVat: '0.050', statedGross: '1.050', lines: [{ invoiceLineId: inv.lines[0].id, quantity: '0', netAmount: '1.000' }] }),
      /closed/
    );
    await reconciled();
  });

  it('refuses at the database to close an order with GR/IR open, or to change a closed order\'s lines', async () => {
    const other = await issuedOrder([{ ...paper, quantity: '2', unitPrice: '10' }]);
    ok(await call('demo-receiver', 'POST', `/v1/procurement/goods-receipts/${(await receive(other, '1')).id}/post`));
    const demo = (await h.conn.db.select().from(tenants).where(eq(tenants.code, 'demo')))[0]!;
    const buyer = (await h.conn.db.select().from(users).where(eq(users.subject, 'demo-buyer')))[0]!;
    const scope = { tenantId: demo.id, userId: buyer.id, isTenantAdmin: false, companyIds: [cid['HOLD-01']!], companyId: cid['HOLD-01']! };
    expect(await dbError(withRls(h.conn.db, scope, tx => tx.execute(sql`update purchase_orders set status = 'CLOSED', closed_by = ${buyer.id}, closed_at = now(), close_reason = 'x' where id = ${other.id}`)))).toMatch(/GR\/IR is not cleared/);
    expect(await dbError(withRls(h.conn.db, scope, tx => tx.execute(sql`update purchase_order_lines set invoiced_qty = 0 where id = ${po.lines[0].id}`)))).toMatch(/closed purchase order cannot change/);
  });
});
