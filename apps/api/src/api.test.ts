import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { auditLog, companies } from './db/schema.ts';
import { startHarness, type Harness } from './test/harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const json = (res: { body: string }) => JSON.parse(res.body);
const firstCompanyId = async (code = 'HOLD-01') => (await h.conn.db.select().from(companies).where(eq(companies.code, code)))[0]!.id;

describe('system', () => {
  it('reports health with a database check and a request id', async () => {
    const res = await h.app.inject({ url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({ status: 'ok', database: 'up' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('echoes a safe client request id and replaces an unsafe one', async () => {
    expect((await h.app.inject({ url: '/healthz', headers: { 'x-request-id': 'trace-123' } })).headers['x-request-id']).toBe('trace-123');
    expect((await h.app.inject({ url: '/healthz', headers: { 'x-request-id': 'bad id with spaces!' } })).headers['x-request-id']).not.toBe('bad id with spaces!');
  });

  it('answers unknown paths with a problem document', async () => {
    const res = await h.app.inject({ url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(json(res)).toMatchObject({ code: 'not_found', status: 404 });
  });
});

describe('authentication', () => {
  it('rejects requests without a token', async () => {
    const res = await h.app.inject({ url: '/v1/me' });
    expect(res.statusCode).toBe(401);
    expect(json(res).code).toBe('missing_token');
  });

  it('rejects a token that is not valid', async () => {
    const res = await h.app.inject({ url: '/v1/me', headers: { authorization: 'Bearer not-a-token' } });
    expect(json(res).code).toBe('invalid_token');
  });

  it('requires multi-factor sign-in when configured', async () => {
    const res = await h.app.inject({ url: '/v1/me', headers: await h.auth('demo-cfo', { mfa: false }) });
    expect(res.statusCode).toBe(401);
    expect(json(res).code).toBe('mfa_required');
  });

  it('rejects a valid sign-in that has no user account', async () => {
    const res = await h.app.inject({ url: '/v1/me', headers: await h.auth('someone-else') });
    expect(res.statusCode).toBe(403);
    expect(json(res).code).toBe('unknown_user');
  });

  it('returns who you are and the companies you can work in', async () => {
    const res = await h.app.inject({ url: '/v1/me', headers: await h.auth('demo-projects') });
    const body = json(res);
    expect(res.statusCode).toBe(200);
    expect(body.user).toMatchObject({ fullName: 'Eng. Salem Al-Maamari', isTenantAdmin: false });
    expect(body.companies.map((c: { code: string }) => c.code)).toEqual(['CON-03']);
    expect(body.companies[0]).toMatchObject({ roles: ['project_director'], approvalLimit: '500000.000' });
    expect(body.activeCompanyId).toBeNull();
  });
});

describe('company context', () => {
  it('binds a request to a company the user belongs to', async () => {
    const id = await firstCompanyId('CON-03');
    const res = await h.app.inject({ url: '/v1/me', headers: { ...(await h.auth('demo-projects')), 'x-company-id': id } });
    expect(json(res).activeCompanyId).toBe(id);
  });

  it('refuses a company the user does not belong to', async () => {
    const res = await h.app.inject({ url: '/v1/me', headers: { ...(await h.auth('demo-projects')), 'x-company-id': await firstCompanyId('HOLD-01') } });
    expect(res.statusCode).toBe(403);
    expect(json(res).code).toBe('company_not_allowed');
  });

  it('lets an organisation administrator open any company in their organisation', async () => {
    const res = await h.app.inject({ url: '/v1/me', headers: { ...(await h.auth('demo-cfo')), 'x-company-id': await firstCompanyId('TECH-04') } });
    expect(res.statusCode).toBe(200);
  });

  it('blocks a locked account', async () => {
    await h.conn.db.execute(sql`update users set status = 'LOCKED' where subject = 'demo-coo'`);
    const res = await h.app.inject({ url: '/v1/me', headers: await h.auth('demo-coo') });
    expect(json(res).code).toBe('account_disabled');
    await h.conn.db.execute(sql`update users set status = 'ACTIVE' where subject = 'demo-coo'`);
  });
});

describe('companies', () => {
  it('lists only the companies you belong to, and everything for an administrator', async () => {
    const member = json(await h.app.inject({ url: '/v1/companies', headers: await h.auth('demo-procurement') }));
    expect(member.data.map((c: { code: string }) => c.code)).toEqual(['CON-03', 'IND-02']);
    const admin = json(await h.app.inject({ url: '/v1/companies', headers: await h.auth('demo-cfo') }));
    expect(admin.data).toHaveLength(4);
  });

  it('pages through results with cursors, without gaps or repeats', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await h.app.inject({ url: `/v1/companies?limit=3${cursor ? `&cursor=${cursor}` : ''}`, headers: await h.auth('demo-cfo') });
      const body = json(res);
      seen.push(...body.data.map((c: { code: string }) => c.code));
      cursor = body.page.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(2);
    expect(seen).toEqual(['CON-03', 'HOLD-01', 'IND-02', 'TECH-04']);
  });

  it('rejects a damaged cursor and an out-of-range limit', async () => {
    const headers = await h.auth('demo-cfo');
    expect(json(await h.app.inject({ url: '/v1/companies?cursor=%%%', headers })).code).toBe('invalid_cursor');
    const bad = await h.app.inject({ url: '/v1/companies?limit=500', headers });
    expect(bad.statusCode).toBe(422);
    expect(json(bad).code).toBe('validation_failed');
  });

  it('only lets an administrator create companies', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/companies',
      headers: { ...(await h.auth('demo-finance')), 'idempotency-key': 'k-forbidden' },
      payload: { code: 'NEW-05', name: 'Not Allowed LLC', country: 'Oman', baseCurrency: 'OMR' }
    });
    expect(res.statusCode).toBe(403);
    expect(json(res).code).toBe('admin_required');
  });

  it('creates a company and writes an audit row in the same step', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/companies',
      headers: { ...(await h.auth('demo-cfo')), 'idempotency-key': 'k-create-1', 'x-request-id': 'req-create-1' },
      payload: { code: 'new-05', name: 'Artify Logistics LLC', country: 'Oman', baseCurrency: 'omr' }
    });
    expect(res.statusCode).toBe(201);
    const company = json(res);
    expect(company).toMatchObject({ code: 'new-05', baseCurrency: 'OMR', status: 'ACTIVE' });
    const rows = await h.conn.db.select().from(auditLog).where(eq(auditLog.entityId, company.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: 'company', action: 'CREATE', requestId: 'req-create-1', actorLabel: 'Nasser Al-Harthy <nasser.alharthy@demo.artify.test>' });
  });

  it('answers a retry with the same key from storage instead of creating a second company', async () => {
    const request = { method: 'POST' as const, url: '/v1/companies', headers: { ...(await h.auth('demo-cfo')), 'idempotency-key': 'k-retry' }, payload: { code: 'RETRY-06', name: 'Retry Trading LLC', country: 'Oman', baseCurrency: 'OMR' } };
    const first = await h.app.inject(request);
    const second = await h.app.inject(request);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect(json(second).id).toBe(json(first).id);
    expect(await h.conn.db.select().from(companies).where(eq(companies.code, 'RETRY-06'))).toHaveLength(1);
  });

  it('rejects the same key used for a different request, and a missing key', async () => {
    const headers = { ...(await h.auth('demo-cfo')), 'idempotency-key': 'k-retry' };
    const reuse = await h.app.inject({ method: 'POST', url: '/v1/companies', headers, payload: { code: 'OTHER-07', name: 'Other Co', country: 'Oman', baseCurrency: 'OMR' } });
    expect(reuse.statusCode).toBe(422);
    expect(json(reuse).code).toBe('idempotency_key_reuse');
    const missing = await h.app.inject({ method: 'POST', url: '/v1/companies', headers: await h.auth('demo-cfo'), payload: { code: 'NOKEY-08', name: 'No Key Co', country: 'Oman', baseCurrency: 'OMR' } });
    expect(missing.statusCode).toBe(400);
    expect(json(missing).code).toBe('idempotency_key_required');
  });

  it('reports a duplicate code and lets the same key be retried afterwards', async () => {
    const headers = { ...(await h.auth('demo-cfo')), 'idempotency-key': 'k-dup' };
    const payload = { code: 'HOLD-01', name: 'Duplicate', country: 'Oman', baseCurrency: 'OMR' };
    const res = await h.app.inject({ method: 'POST', url: '/v1/companies', headers, payload });
    expect(res.statusCode).toBe(409);
    expect(json(res).code).toBe('company_code_taken');
    expect((await h.app.inject({ method: 'POST', url: '/v1/companies', headers, payload })).statusCode).toBe(409); // not "reuse": failures are not stored
  });

  it('validates the body and the currency', async () => {
    const headers = { ...(await h.auth('demo-cfo')), 'idempotency-key': 'k-invalid' };
    const bad = await h.app.inject({ method: 'POST', url: '/v1/companies', headers, payload: { code: 'x', name: '', country: 'Oman', baseCurrency: 'OMR' } });
    expect(bad.statusCode).toBe(422);
    expect(json(bad).errors.map((e: { path: string }) => e.path).sort()).toEqual(['code', 'name']);
    const currency = await h.app.inject({ method: 'POST', url: '/v1/companies', headers: { ...headers, 'idempotency-key': 'k-invalid-2' }, payload: { code: 'CUR-09', name: 'Bad Currency', country: 'Oman', baseCurrency: 'XXX' } });
    expect(json(currency).code).toBe('unknown_currency');
  });

  it('records before and after values when a company changes', async () => {
    const id = await firstCompanyId('IND-02');
    const res = await h.app.inject({ method: 'PATCH', url: `/v1/companies/${id}`, headers: await h.auth('demo-cfo'), payload: { status: 'SUSPENDED' } });
    expect(res.statusCode).toBe(200);
    const rows = await h.conn.db.select().from(auditLog).where(eq(auditLog.entityId, id));
    const update = rows.find(r => r.action === 'UPDATE')!;
    expect(update.before).toMatchObject({ status: 'ACTIVE' });
    expect(update.after).toMatchObject({ status: 'SUSPENDED' });
    await h.app.inject({ method: 'PATCH', url: `/v1/companies/${id}`, headers: await h.auth('demo-cfo'), payload: { status: 'ACTIVE' } });
  });

  it('refuses an empty change and an unknown company', async () => {
    const headers = await h.auth('demo-cfo');
    const id = await firstCompanyId('IND-02');
    expect((await h.app.inject({ method: 'PATCH', url: `/v1/companies/${id}`, headers, payload: {} })).statusCode).toBe(422);
    expect((await h.app.inject({ method: 'PATCH', url: '/v1/companies/00000000-0000-4000-8000-000000000000', headers, payload: { name: 'Ghost' } })).statusCode).toBe(404);
  });
});

describe('audit log', () => {
  it('is readable by an administrator, newest first, with filters and paging', async () => {
    const headers = await h.auth('demo-cfo');
    const all = json(await h.app.inject({ url: '/v1/audit-log?limit=2', headers }));
    expect(all.data).toHaveLength(2);
    expect(all.data[0].id).toBeGreaterThan(all.data[1].id);
    expect(all.page.nextCursor).toBeTruthy();
    const next = json(await h.app.inject({ url: `/v1/audit-log?limit=2&cursor=${all.page.nextCursor}`, headers }));
    expect(next.data[0].id).toBeLessThan(all.data[1].id);
    const creates = json(await h.app.inject({ url: '/v1/audit-log?entity=company', headers }));
    expect(creates.data.every((e: { entity: string }) => e.entity === 'company')).toBe(true);
  });

  it('is limited to the active company for people with admin rights there, and closed to others', async () => {
    const denied = await h.app.inject({ url: '/v1/audit-log', headers: await h.auth('demo-finance') });
    expect(denied.statusCode).toBe(403);
    expect(json(denied).code).toBe('audit_access_denied');
    const indId = await firstCompanyId('IND-02');
    const auditor = await h.app.inject({ url: '/v1/audit-log', headers: { ...(await h.auth('demo-auditor')), 'x-company-id': indId } });
    expect(auditor.statusCode).toBe(200);
    const entries = json(auditor).data as { companyId: string | null }[];
    expect(entries.length).toBeGreaterThan(0); // the earlier status change on IND-02
    expect(entries.every(e => e.companyId === indId)).toBe(true);
  });
});

describe('OpenAPI document', () => {
  it('describes every route, with auth, idempotency and error responses', async () => {
    const doc = json(await h.app.inject({ url: '/openapi.json' }));
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/healthz', '/v1/me', '/v1/companies', '/v1/companies/{id}', '/v1/audit-log']));
    const create = doc.paths['/v1/companies'].post;
    expect(create.security).toEqual([{ bearerAuth: [] }]);
    expect(create.parameters.some((p: { name: string; required: boolean }) => p.name === 'Idempotency-Key' && p.required)).toBe(true);
    expect(create.requestBody.content['application/json'].schema.properties.baseCurrency).toBeTruthy();
    expect(create.responses['422']).toBeTruthy();
    expect(doc.components.schemas.Problem.properties.code).toBeTruthy();
    expect(doc.paths['/healthz'].get.security).toEqual([]);
  });
});

describe('users, roles and branches', () => {
  it('lists users with their memberships for an administrator only', async () => {
    const admin = json(await h.app.inject({ url: '/v1/users?limit=100', headers: await h.auth('demo-cfo') }));
    expect(admin.data.length).toBeGreaterThanOrEqual(12);
    const cfo = admin.data.find((u: { email: string }) => u.email === 'nasser.alharthy@demo.artify.test');
    expect(cfo).toMatchObject({ status: 'ACTIVE', isTenantAdmin: true });
    expect(cfo.memberships[0]).toMatchObject({ roles: ['cfo'] });
    expect(JSON.stringify(admin)).not.toContain('demo-cfo'); // the identity provider's subject is not exposed
    const denied = await h.app.inject({ url: '/v1/users', headers: await h.auth('demo-procurement') });
    expect(denied.statusCode).toBe(403);
    expect(json(denied).code).toBe('admin_required');
  });

  it('returns the role catalogue with the memberships the caller can see', async () => {
    const admin = json(await h.app.inject({ url: '/v1/roles', headers: await h.auth('demo-cfo') }));
    const cfo = admin.data.find((r: { role: string }) => r.role === 'cfo');
    expect(cfo.permissions).toContain('POST');
    expect(cfo.memberCount).toBeGreaterThan(0);
    const member = json(await h.app.inject({ url: '/v1/roles', headers: await h.auth('demo-procurement') }));
    const seen = member.data.reduce((n: number, r: { memberCount: number }) => n + r.memberCount, 0);
    const all = admin.data.reduce((n: number, r: { memberCount: number }) => n + r.memberCount, 0);
    expect(seen).toBeLessThan(all);
  });
});

describe('user and branch changes', () => {
  const post = async (url: string, payload: unknown, key: string, who = 'demo-cfo', method: 'POST' | 'PATCH' = 'POST', extra: Record<string, string> = {}) =>
    h.app.inject({ method, url, payload: payload as object, headers: { ...(await h.auth(who)), ...(method === 'POST' ? { 'idempotency-key': key } : {}), ...extra } });

  it('creates a user, gives a company role, changes status and removes access, all audited', async () => {
    const companyId = json(await h.app.inject({ url: '/v1/companies', headers: await h.auth('demo-cfo') })).data[0].id;
    const created = await post('/v1/users', { email: 'New.Person@demo.artify.test', fullName: 'New Person' }, 'u-1');
    expect(created.statusCode).toBe(201);
    const user = json(created);
    expect(user).toMatchObject({ email: 'new.person@demo.artify.test', status: 'ACTIVE', isTenantAdmin: false, signInLinked: false });
    expect((await post('/v1/users', { email: 'new.person@demo.artify.test', fullName: 'Dup' }, 'u-2')).statusCode).toBe(409);
    const bad = await post(`/v1/users/${user.id}/memberships`, { companyId, roles: ['wizard'] }, 'm-0');
    expect(bad.statusCode).toBe(422);
    const member = await post(`/v1/users/${user.id}/memberships`, { companyId, roles: ['buyer', 'buyer'], approvalLimit: '500.000' }, 'm-1');
    expect(json(member)).toMatchObject({ roles: ['buyer'], approvalLimit: '500.000' });
    const patched = await post(`/v1/users/${user.id}`, { status: 'LOCKED', fullName: 'New P.' }, '', 'demo-cfo', 'PATCH');
    expect(json(patched)).toMatchObject({ status: 'LOCKED', fullName: 'New P.' });
    const removed = await post(`/v1/users/${user.id}/memberships/${companyId}/remove`, {}, 'm-2');
    expect(json(removed)).toEqual({ removed: true });
    const audit = json(await h.app.inject({ url: '/v1/audit-log?limit=100', headers: await h.auth('demo-cfo') })).data.filter((e: { entityId: string }) => e.entityId === user.id);
    expect(audit.map((e: { entity: string; action: string }) => `${e.entity}:${e.action}`).sort()).toEqual(['membership:CREATE', 'membership:DELETE', 'user:CREATE', 'user:UPDATE']);
  });

  it('keeps administrators from locking themselves out and non-administrators out of user changes', async () => {
    const me = json(await h.app.inject({ url: '/v1/users?limit=100', headers: await h.auth('demo-cfo') })).data.find((u: { email: string }) => u.email === 'nasser.alharthy@demo.artify.test');
    const self = await post(`/v1/users/${me.id}`, { status: 'LOCKED' }, '', 'demo-cfo', 'PATCH');
    expect(self.statusCode).toBe(422);
    expect(json(self).code).toBe('self_lockout');
    expect((await post('/v1/users', { email: 'x@demo.artify.test', fullName: 'Xx' }, 'u-9', 'demo-procurement')).statusCode).toBe(403);
  });

  it('manages branches within a company and refuses duplicate codes and outsiders', async () => {
    const companyId = json(await h.app.inject({ url: '/v1/companies', headers: await h.auth('demo-cfo') })).data[0].id;
    const created = await post('/v1/branches', { companyId, code: 'MUSCAT-01', name: 'Muscat Branch' }, 'b-1');
    expect(created.statusCode).toBe(201);
    const branch = json(created);
    expect(branch).toMatchObject({ code: 'MUSCAT-01', isActive: true, isTaxBranch: false });
    expect((await post('/v1/branches', { companyId, code: 'MUSCAT-01', name: 'Again' }, 'b-2')).statusCode).toBe(409);
    expect((await post('/v1/branches', { companyId, code: 'X-01', name: 'No' }, 'b-3', 'demo-procurement', 'POST', { 'x-company-id': companyId })).statusCode).toBe(403);
    const changed = await post(`/v1/branches/${branch.id}`, { isActive: false, manager: 'A. Manager' }, '', 'demo-cfo', 'PATCH');
    expect(json(changed)).toMatchObject({ isActive: false, manager: 'A. Manager' });
    const list = json(await h.app.inject({ url: '/v1/branches', headers: await h.auth('demo-cfo') }));
    expect(list.data.map((b: { code: string }) => b.code)).toContain('MUSCAT-01');
  });
});
