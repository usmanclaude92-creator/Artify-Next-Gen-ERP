import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { withRls } from './db/rls.ts';
import { approvalRequests, auditLog, companies, purchaseRequisitions, suppliers, tenants, users } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-17c (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-56 to D-59): purchase requisitions, their approval and their
// conversion into a draft purchase order. All data is the fictional demo tenant.
let h: Harness;
const cid: Record<string, string> = {};
let supplierId = '';
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
  const sups = await h.conn.db.select().from(suppliers).where(eq(suppliers.companyId, cid['HOLD-01']!));
  supplierId = sups.find(s => s.code === 'SUP-0001')!.id;
});
afterAll(async () => {
  await h.close();
});

type Body = Record<string, any> & { errors?: { message: string }[] };
let n = 0;
const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', url: string, opts: { company?: string; body?: unknown; key?: string } = {}) => {
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), 'x-company-id': cid[opts.company ?? 'HOLD-01']!, ...(method === 'POST' ? { 'idempotency-key': opts.key ?? `pr-${++n}` } : {}) },
    payload: (opts.body ?? (method === 'POST' ? {} : undefined)) as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Body };
};
const messages = (b: Body) => [b.detail, ...(b.errors ?? []).map(e => e.message)].join(' | ');

const prBody = (over: Record<string, unknown> = {}, lines?: unknown[]) => ({
  title: 'Printer paper for the finance office (demo)',
  neededBy: '2026-12-20',
  lines: lines ?? [
    { description: 'Printer paper, boxes', quantity: '100', uom: 'BOX', estimatedUnitPrice: '10', accountCode: '6020', costCenter: 'CC-ADM' },
    { description: 'Toner cartridges', quantity: '4', uom: 'EA', estimatedUnitPrice: '25.5', accountCode: '6020' }
  ],
  ...over
});
const BASE = '/v1/procurement/requisitions';

async function approvedPr(over: Record<string, unknown> = {}) {
  const created = await call('demo-buyer', 'POST', BASE, { body: prBody(over) });
  expect(created.status, messages(created.body)).toBe(201);
  const submitted = await call('demo-buyer', 'POST', `${BASE}/${created.body.id}/submit`);
  expect(submitted.status, messages(submitted.body)).toBe(200);
  const approved = await call('demo-finance', 'POST', `${BASE}/${created.body.id}/approve`, { body: { note: 'ok' } });
  expect(approved.status, messages(approved.body)).toBe(200);
  return approved.body;
}
const convertBody = (pr: Body, over: Record<string, unknown> = {}) => ({
  supplierId,
  orderDate: '2026-12-10',
  lines: (pr.lines as Body[]).map(l => ({ lineId: l.id, taxCode: 'VAT-STD' })),
  ...over
});

describe('the happy path: raise, approve, convert into a draft order', () => {
  let pr: Body;

  it('numbers the draft from the PR series and totals the estimate before VAT', async () => {
    const created = await call('demo-buyer', 'POST', BASE, { body: prBody() });
    expect(created.status, messages(created.body)).toBe(201);
    expect(created.body).toMatchObject({ status: 'DRAFT', currency: 'OMR', estimatedTotal: '1102.000', number: expect.stringMatching(/^PR-2026-\d{4}$/) });
    expect(created.body.lines).toMatchObject([
      { lineNo: 1, estimatedAmount: '1000.000', accountCode: '6020', costCenter: 'CC-ADM' },
      { lineNo: 2, estimatedAmount: '102.000', costCenter: null }
    ]);
    pr = created.body;
  });

  it('lets only the requester change the draft', async () => {
    const other = await call('demo-cfo', 'PATCH', `${BASE}/${pr.id}`, { body: prBody({ title: 'Changed by someone else' }) });
    expect(other.status).toBe(403);
    expect(other.body.code).toBe('not_requester');
    const own = await call('demo-buyer', 'PATCH', `${BASE}/${pr.id}`, { body: prBody({ title: 'Printer paper and toner (demo)' }) });
    expect(own.status, messages(own.body)).toBe(200);
    expect(own.body.title).toBe('Printer paper and toner (demo)');
  });

  it('asks for one approval of the estimated total, refused to the requester and to roles without APPROVE (D-56)', async () => {
    const submitted = await call('demo-buyer', 'POST', `${BASE}/${pr.id}/submit`);
    expect(submitted.body.status).toBe('SUBMITTED');
    const [request] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.id, submitted.body.approvalRequestId));
    expect(request).toMatchObject({ documentType: 'purchase_requisition', status: 'PENDING', amount: '1102.000' });
    expect((await call('demo-buyer', 'POST', `${BASE}/${pr.id}/approve`)).body.code).toBe('no_permission');
    expect((await call('demo-buyer', 'PATCH', `${BASE}/${pr.id}`, { body: prBody() })).status).toBe(422);
    const approved = await call('demo-finance', 'POST', `${BASE}/${pr.id}/approve`, { body: { note: 'Within budget' } });
    expect(approved.status, messages(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ status: 'APPROVED', approvedByLabel: expect.any(String) });
    pr = approved.body;
  });

  it('converts it whole into one draft order that still needs its own approval (D-57, D-58)', async () => {
    const converted = await call('demo-buyer', 'POST', `${BASE}/${pr.id}/convert`, { body: convertBody(pr, { lines: [{ lineId: pr.lines[0].id, taxCode: 'VAT-STD', unitPrice: '9.5' }, { lineId: pr.lines[1].id, taxCode: 'VAT-STD' }] }) });
    expect(converted.status, messages(converted.body)).toBe(201);
    const po = converted.body.purchaseOrder;
    expect(converted.body.requisition).toMatchObject({ status: 'CONVERTED', poId: po.id, poNumber: po.number, poStatus: 'DRAFT' });
    expect(po).toMatchObject({ status: 'DRAFT', requisitionId: pr.id, requisitionNumber: pr.number, orderDate: '2026-12-10', netTotal: '1052.000', vatTotal: '52.600', grossTotal: '1104.600' });
    expect(po.lines).toMatchObject([
      { description: 'Printer paper, boxes', quantity: '100.000', unitPrice: '9.500000', accountCode: '6020', costCenter: 'CC-ADM', requisitionLineId: pr.lines[0].id },
      { description: 'Toner cartridges', unitPrice: '25.500000', requisitionLineId: pr.lines[1].id }
    ]);
    expect((await call('demo-buyer', 'POST', `/v1/procurement/purchase-orders/${po.id}/issue`)).status).toBe(422);
    const again = await call('demo-buyer', 'POST', `${BASE}/${pr.id}/convert`, { body: convertBody(pr) });
    expect(again.status).toBe(422);
  });

  it('keeps the link when the draft order is edited, and shows the order on the requisition', async () => {
    const shown = await call('demo-auditor', 'GET', `${BASE}/${pr.id}`);
    const poId = shown.body.poId as string;
    const po = (await call('demo-buyer', 'GET', `/v1/procurement/purchase-orders/${poId}`)).body;
    const lines = (po.lines as Body[]).map(l => ({ description: l.description, quantity: l.quantity, uom: l.uom, unitPrice: l.unitPrice, taxCode: l.taxCode, accountCode: l.accountCode, costCenter: l.costCenter ?? undefined }));
    const edited = await call('demo-buyer', 'PATCH', `/v1/procurement/purchase-orders/${poId}`, { body: { supplierId, orderDate: '2026-12-11', lines } });
    expect(edited.status, messages(edited.body)).toBe(200);
    expect(edited.body.lines.map((l: Body) => l.requisitionLineId)).toEqual([pr.lines[0].id, pr.lines[1].id]);
  });

  it('audits every step', async () => {
    const actions = (await h.conn.db.select().from(auditLog).where(eq(auditLog.entityId, pr.id))).map(a => a.action);
    expect(actions).toEqual(expect.arrayContaining(['CREATE', 'UPDATE', 'SUBMIT', 'APPROVE', 'CONVERT']));
  });
});

describe('refusals', () => {
  it('rejects back to draft with a reason, and cancels with its open request', async () => {
    const created = await call('demo-buyer', 'POST', BASE, { body: prBody() });
    await call('demo-buyer', 'POST', `${BASE}/${created.body.id}/submit`);
    expect((await call('demo-finance', 'POST', `${BASE}/${created.body.id}/reject`, { body: {} })).status).toBe(422);
    const rejected = await call('demo-finance', 'POST', `${BASE}/${created.body.id}/reject`, { body: { note: 'Use the framework stock first' } });
    expect(rejected.body).toMatchObject({ status: 'DRAFT', approvalRequestId: null });
    const resubmitted = await call('demo-buyer', 'POST', `${BASE}/${created.body.id}/submit`);
    const cancelled = await call('demo-buyer', 'POST', `${BASE}/${created.body.id}/cancel`, { body: { reason: 'No longer needed' } });
    expect(cancelled.body.status).toBe('CANCELLED');
    const [request] = await h.conn.db.select().from(approvalRequests).where(eq(approvalRequests.id, resubmitted.body.approvalRequestId));
    expect(request!.status).toBe('CANCELLED');
    expect((await call('demo-buyer', 'POST', `${BASE}/${created.body.id}/submit`)).status).toBe(422);
  });

  it('refuses converting before approval, part of a requisition, or with a tax code not in force', async () => {
    const created = await call('demo-buyer', 'POST', BASE, { body: prBody() });
    expect((await call('demo-buyer', 'POST', `${BASE}/${created.body.id}/convert`, { body: convertBody(created.body) })).status).toBe(422);
    const pr = await approvedPr();
    const part = await call('demo-buyer', 'POST', `${BASE}/${pr.id}/convert`, { body: convertBody(pr, { lines: [{ lineId: pr.lines[0].id, taxCode: 'VAT-STD' }] }) });
    expect(part.status).toBe(422);
    expect(messages(part.body)).toMatch(/converted whole/);
    const badTax = await call('demo-buyer', 'POST', `${BASE}/${pr.id}/convert`, { body: convertBody(pr, { lines: (pr.lines as Body[]).map(l => ({ lineId: l.id, taxCode: 'NOPE' })) }) });
    expect(badTax.status).toBe(422);
    expect((await call('demo-auditor', 'GET', `${BASE}/${pr.id}`)).body.status).toBe('APPROVED');
  });

  it('refuses control and header accounts, roles without pr.create, and an estimate above the approver\'s limit', async () => {
    const control = await call('demo-buyer', 'POST', BASE, { body: prBody({}, [{ description: 'x', quantity: '1', uom: 'EA', estimatedUnitPrice: '1', accountCode: '2010' }]) });
    expect(control.status).toBe(422);
    expect((await call('demo-receiver', 'POST', BASE, { body: prBody() })).status).toBe(403);
    expect((await call('demo-ap', 'POST', BASE, { body: prBody() })).status).toBe(403);
    const big = await call('demo-buyer', 'POST', BASE, { body: prBody({}, [{ description: 'Fit-out', quantity: '1', uom: 'LOT', estimatedUnitPrice: '300000', accountCode: '6020' }]) });
    await call('demo-buyer', 'POST', `${BASE}/${big.body.id}/submit`);
    expect((await call('demo-finance', 'POST', `${BASE}/${big.body.id}/approve`)).body.code).toBe('over_limit');
    expect((await call('demo-cfo', 'POST', `${BASE}/${big.body.id}/approve`)).status).toBe(200);
  });

  it('stops self-approval by an approver who raised the requisition', async () => {
    const created = await call('demo-cfo', 'POST', BASE, { body: prBody() });
    await call('demo-cfo', 'POST', `${BASE}/${created.body.id}/submit`);
    const self = await call('demo-cfo', 'POST', `${BASE}/${created.body.id}/approve`);
    expect(self.status).toBe(403);
    expect(self.body.code).toBe('self_approval');
  });

  it('keeps requisition approvals out of the generic approval routes', async () => {
    const made = await call('demo-finance', 'POST', '/v1/approvals', { body: { documentType: 'purchase_requisition', documentId: 'x', description: 'x', amount: '1.000', currency: 'OMR' } });
    expect(made.status).toBe(409);
  });
});

describe('database rules (hold even if the API is bypassed)', () => {
  it('fixes a submitted requisition\'s amount and lines, and a converted one entirely', async () => {
    const [converted] = await h.conn.db.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.status, 'CONVERTED')).limit(1);
    await expect(h.conn.db.update(purchaseRequisitions).set({ notes: 'rewrite' }).where(eq(purchaseRequisitions.id, converted!.id))).rejects.toThrow();
    const [approved] = await h.conn.db.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.status, 'APPROVED')).limit(1);
    await expect(h.conn.db.update(purchaseRequisitions).set({ estimatedTotal: '1.000' }).where(eq(purchaseRequisitions.id, approved!.id))).rejects.toThrow();
    await expect(h.conn.db.update(purchaseRequisitions).set({ status: 'DRAFT' }).where(eq(purchaseRequisitions.id, approved!.id))).rejects.toThrow();
    await expect(h.conn.db.execute(sql`delete from purchase_requisition_lines where requisition_id = ${approved!.id}`)).rejects.toThrow();
    await expect(h.conn.db.update(purchaseRequisitions).set({ status: 'CONVERTED' }).where(eq(purchaseRequisitions.id, approved!.id))).rejects.toThrow();
  });

  it('shows requisitions only in their company', async () => {
    expect((await call('demo-procurement', 'GET', BASE, { company: 'IND-02' })).body.data).toEqual([]);
    const demo = (await h.conn.db.select().from(tenants).where(eq(tenants.code, 'demo')))[0]!;
    const zaid = (await h.conn.db.select().from(users).where(eq(users.subject, 'demo-finance')))[0]!;
    const seen = await withRls(h.conn.db, { tenantId: demo.id, userId: zaid.id, isTenantAdmin: false, companyIds: [cid['IND-02']!] }, async tx => (await tx.select().from(purchaseRequisitions)).length);
    expect(seen).toBe(0);
  });

  it('refuses a requisition in a company with no PR number series', async () => {
    const res = await call('demo-procurement', 'POST', BASE, { company: 'IND-02', body: prBody() });
    expect(res.status).toBe(422);
  });
});
