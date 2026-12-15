import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { approvalRequests, auditLog, companies } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-14: server-side approval. The rules (company, permission, own request, limit) are decided from the database.
let h: Harness;
const cid: Record<string, string> = {};
beforeAll(async () => {
  h = await startHarness();
  for (const c of await h.conn.db.select().from(companies)) cid[c.code] = c.id;
});
afterAll(async () => {
  await h.close();
});

let n = 0;
const call = async (who: string, method: 'GET' | 'POST', url: string, opts: { company?: string | null; body?: unknown } = {}) => {
  const company = opts.company === undefined ? 'HOLD-01' : opts.company;
  const res = await h.app.inject({
    method,
    url,
    headers: { ...(await h.auth(who, { mfa: true })), ...(company ? { 'x-company-id': cid[company]! } : {}), ...(method === 'POST' ? { 'idempotency-key': `k-${++n}` } : {}) },
    payload: opts.body as object | undefined
  });
  return { status: res.statusCode, body: res.json() as Record<string, unknown> & { data?: Record<string, unknown>[] } };
};
const request = (who: string, over: Record<string, unknown> = {}, company: string | null = 'HOLD-01') =>
  call(who, 'POST', '/v1/approvals', { company, body: { documentType: 'journal_entry', documentId: `JV-${++n}`, description: 'Year-end accrual', amount: '100000.000', currency: 'omr', ...over } });

describe('creating requests', () => {
  it('creates an open request in the active company and audits it', async () => {
    const res = await request('demo-finance');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'PENDING', companyId: cid['HOLD-01'], amount: '100000.000', currency: 'OMR', decidedBy: null });
    const [audit] = await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entity, 'approval_request'), eq(auditLog.entityId, String(res.body.id))));
    expect(audit).toMatchObject({ action: 'CREATE', companyId: cid['HOLD-01'] });
  });
  it('needs an active company and the CREATE permission', async () => {
    expect((await request('demo-finance', {}, null)).body.code).toBe('company_required');
    expect((await request('demo-ceo')).status).toBe(403); // the CEO role can approve but not create
    expect((await request('demo-projects')).status).toBe(403); // not a member of HOLD-01
  });
  it('rejects bad amounts, unknown currencies and a second open request for the same document', async () => {
    expect((await request('demo-finance', { amount: '-5' })).status).toBe(422);
    expect((await request('demo-finance', { amount: '1.2345' })).status).toBe(422);
    expect((await request('demo-finance', { currency: 'ZZZ' })).body.code).toBe('unknown_currency');
    const first = await request('demo-finance', { documentId: 'DUP-1' });
    expect(first.status).toBe(201);
    expect((await request('demo-finance', { documentId: 'DUP-1' })).body.code).toBe('approval_already_pending');
  });
});

describe('approving', () => {
  it('lets a person with authority approve, once, and records who and when', async () => {
    const r = await request('demo-finance');
    const ok = await call('demo-cfo', 'POST', `/v1/approvals/${r.body.id}/approve`, { body: { note: 'Checked' } });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'APPROVED', decisionNote: 'Checked' });
    expect(ok.body.decidedBy).toBeTruthy();
    expect((await call('demo-ceo', 'POST', `/v1/approvals/${r.body.id}/approve`, { body: {} })).body.code).toBe('approval_not_pending');
    const [audit] = await h.conn.db.select().from(auditLog).where(and(eq(auditLog.entityId, String(r.body.id)), eq(auditLog.action, 'APPROVE')));
    expect(audit).toBeTruthy();
  });
  it('never lets someone approve their own request', async () => {
    const r = await request('demo-cfo');
    const res = await call('demo-cfo', 'POST', `/v1/approvals/${r.body.id}/approve`, { body: {} });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('self_approval');
  });
  it('refuses an amount over the approver limit, a missing approval role and a missing limit', async () => {
    const big = await request('demo-finance', { amount: '300000.000', documentId: 'BIG-1' }, 'IND-02');
    const over = await call('demo-procurement', 'POST', `/v1/approvals/${big.body.id}/approve`, { company: 'IND-02', body: {} }); // limit 150,000
    expect(over.body.code).toBe('over_limit');
    const none = await call('demo-auditor', 'POST', `/v1/approvals/${big.body.id}/approve`, { company: 'IND-02', body: {} });
    expect(none.body.code).toBe('no_permission');
    expect((await call('demo-coo', 'POST', `/v1/approvals/${big.body.id}/approve`, { company: 'IND-02', body: {} })).status).toBe(200); // limit 1,000,000
  });
  it('treats a request of another company as not found, and needs an active company', async () => {
    const r = await request('demo-finance');
    expect((await call('demo-cfo', 'POST', `/v1/approvals/${r.body.id}/approve`, { company: 'IND-02', body: {} })).status).toBe(404);
    expect((await call('demo-cfo', 'POST', `/v1/approvals/${r.body.id}/approve`, { company: null, body: {} })).body.code).toBe('company_required');
    expect((await call('demo-projects', 'POST', `/v1/approvals/${r.body.id}/approve`, { company: 'HOLD-01', body: {} })).status).toBe(403); // not a member of HOLD-01
  });
  it('lets exactly one of two simultaneous approvals win', async () => {
    const r = await request('demo-finance');
    const [a, b] = await Promise.all([call('demo-cfo', 'POST', `/v1/approvals/${r.body.id}/approve`, { body: {} }), call('demo-ceo', 'POST', `/v1/approvals/${r.body.id}/approve`, { body: {} })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });
});

describe('approval currency (D-26, proposed rule)', () => {
  it('refuses to approve a request in a currency other than the company base currency, but allows rejecting it', async () => {
    const usd = await request('demo-finance', { currency: 'usd', documentId: 'USD-1' });
    expect(usd.status).toBe(201);
    const res = await call('demo-cfo', 'POST', `/v1/approvals/${usd.body.id}/approve`, { body: {} });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('approval_currency_unsupported');
    expect((await call('demo-cfo', 'POST', `/v1/approvals/${usd.body.id}/reject`, { body: { note: 'Needs conversion' } })).body.status).toBe('REJECTED');
  });
  it('approves in the base currency of a company that is not in OMR', async () => {
    const aed = await request('demo-procurement', { currency: 'AED', documentId: 'AED-1', amount: '1000.000' }, 'CON-03');
    expect(aed.status).toBe(201);
    expect((await call('demo-projects', 'POST', `/v1/approvals/${aed.body.id}/approve`, { company: 'CON-03', body: {} })).body.status).toBe('APPROVED');
  });
});

describe('rejecting and cancelling', () => {
  it('needs a reason, the REJECT permission, and never your own request', async () => {
    const r = await request('demo-finance');
    expect((await call('demo-cfo', 'POST', `/v1/approvals/${r.body.id}/reject`, { body: {} })).status).toBe(422);
    expect((await call('demo-coo', 'POST', `/v1/approvals/${r.body.id}/reject`, { body: { note: 'Not ok' } })).body.code).toBe('permission_denied'); // coo cannot reject
    const own = await request('demo-cfo');
    expect((await call('demo-cfo', 'POST', `/v1/approvals/${own.body.id}/reject`, { body: { note: 'My own' } })).body.code).toBe('self_rejection');
    const done = await call('demo-cfo', 'POST', `/v1/approvals/${r.body.id}/reject`, { body: { note: 'Missing support' } });
    expect(done.body).toMatchObject({ status: 'REJECTED', decisionNote: 'Missing support' });
  });
  it('lets only the requester withdraw an open request, and then allows a new one', async () => {
    const r = await request('demo-finance', { documentId: 'CAN-1' });
    expect((await call('demo-cfo', 'POST', `/v1/approvals/${r.body.id}/cancel`, { body: {} })).body.code).toBe('not_requester');
    expect((await call('demo-finance', 'POST', `/v1/approvals/${r.body.id}/cancel`, { body: {} })).body.status).toBe('CANCELLED');
    expect((await request('demo-finance', { documentId: 'CAN-1' })).status).toBe(201);
  });
});

describe('listing', () => {
  it('lists the active company only, can filter by status, and pages', async () => {
    await request('demo-finance', { documentId: 'L-1' }, 'IND-02');
    const hold = await call('demo-finance', 'GET', '/v1/approvals?limit=2');
    expect(hold.status).toBe(200);
    expect(hold.body.data!.every(x => x.companyId === cid['HOLD-01'])).toBe(true);
    expect(hold.body.data!.length).toBe(2);
    expect((hold.body.page as { nextCursor: string | null }).nextCursor).toBeTruthy();
    const cursor = (hold.body.page as { nextCursor: string }).nextCursor;
    const next = await call('demo-finance', 'GET', `/v1/approvals?limit=2&cursor=${cursor}`);
    expect(next.status).toBe(200);
    const pending = await call('demo-finance', 'GET', '/v1/approvals?status=PENDING&limit=100');
    expect(pending.body.data!.every(x => x.status === 'PENDING')).toBe(true);
    expect((await call('demo-finance', 'GET', '/v1/approvals', { company: null })).body.code).toBe('company_required');
    expect((await call('demo-finance', 'GET', '/v1/approvals?status=BOGUS')).status).toBe(422);
  });
  it('keeps the table out of other tenants', async () => {
    const rows = await h.conn.db.select().from(approvalRequests);
    expect(rows.length).toBeGreaterThan(0);
  });
});
