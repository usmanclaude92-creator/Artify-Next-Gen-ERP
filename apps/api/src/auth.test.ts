import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SignJWT, generateKeyPair, type CryptoKey } from 'jose';
import { buildApp, allRoutes } from './app.ts';
import { createTokenVerifier, hasSecondFactor, OIDC_ALGORITHMS } from './auth.ts';
import { loadConfig } from './config.ts';
import type { Connection } from './db/connect.ts';
import { seedDemo } from './db/seed.ts';
import { freshDb } from './test/helpers.ts';
import { startHarness, type Harness } from './test/harness.ts';
import type { FastifyInstance } from 'fastify';

// Tokens shaped like Supabase Auth's (ES256, role, aal, amr objects, app_metadata) verified through the same code
// path production uses, with a local key instead of the provider's JWKS endpoint.
const ISSUER = 'https://example-project.supabase.test/auth/v1';
const AUDIENCE = 'authenticated';
const env = {
  NODE_ENV: 'production',
  DATABASE_URL: 'pglite://memory',
  OIDC_ISSUER: ISSUER,
  OIDC_AUDIENCE: AUDIENCE,
  OIDC_JWKS_URI: 'https://example-project.supabase.test/auth/v1/.well-known/jwks.json'
};

let publicKey: CryptoKey;
let privateKey: CryptoKey;
let conn: Connection;
let app: FastifyInstance;

interface Claims {
  sub?: string;
  role?: string;
  aal?: string;
  amr?: unknown;
  email?: string;
  app_metadata?: unknown;
  user_metadata?: unknown;
  iss?: string;
  aud?: string;
  exp?: string | number | null;
}

async function token(claims: Claims = {}, alg = 'ES256'): Promise<string> {
  const { sub = 'demo-cfo', iss = ISSUER, aud = AUDIENCE, exp = '1h', ...rest } = claims;
  const jwt = new SignJWT({ role: 'authenticated', aal: 'aal2', amr: [{ method: 'password' }, { method: 'totp' }], ...rest })
    .setProtectedHeader({ alg })
    .setSubject(sub)
    .setIssuer(iss)
    .setAudience(aud)
    .setIssuedAt();
  if (exp !== null) jwt.setExpirationTime(exp);
  return jwt.sign(privateKey);
}
const bearer = async (claims?: Claims) => ({ authorization: `Bearer ${await token(claims)}` });
const json = (res: { body: string }) => JSON.parse(res.body);

beforeAll(async () => {
  ({ publicKey, privateKey } = await generateKeyPair('ES256'));
  conn = await freshDb();
  await seedDemo(conn.db);
  const config = loadConfig({ ...env, NODE_ENV: 'test', REQUIRE_MFA: 'true', RATE_LIMIT_MAX: '2000' }); // the route sweep below sends one request per route (over 300 since T-19g)
  app = await buildApp({ config, db: conn.db, verify: createTokenVerifier(config, { keys: async () => publicKey }) });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await conn.close();
});

describe('provider-shaped sign-ins (production configuration)', () => {
  it('requires multi-factor sign-in in production by default', () => {
    expect(loadConfig(env).REQUIRE_MFA).toBe(true);
  });

  it('accepts a Supabase token with aal2 and a TOTP method', async () => {
    const res = await app.inject({ url: '/v1/me', headers: await bearer() });
    expect(res.statusCode).toBe(200);
    expect(json(res).session.mfa).toBe(true);
    expect(json(res).user.email).toBe('nasser.alharthy@demo.artify.test');
  });

  it('rejects a password-only sign-in (aal1)', async () => {
    const res = await app.inject({ url: '/v1/me', headers: await bearer({ aal: 'aal1', amr: [{ method: 'password' }] }) });
    expect(res.statusCode).toBe(401);
    expect(json(res).code).toBe('mfa_required');
  });

  it('does not treat a password or magic-link method as a second factor', () => {
    expect(hasSecondFactor({ amr: [{ method: 'password' }, { method: 'otp' }] })).toBe(false);
    expect(hasSecondFactor({ amr: ['pwd'] })).toBe(false);
    expect(hasSecondFactor({ aal: 'aal2' })).toBe(true);
    expect(hasSecondFactor({ amr: ['pwd', 'mfa'] })).toBe(true);
    expect(hasSecondFactor({ amr: [{ method: 'totp' }] })).toBe(true);
    expect(hasSecondFactor({})).toBe(false);
  });

  it('rejects anon and service_role tokens', async () => {
    for (const role of ['anon', 'service_role']) {
      const res = await app.inject({ url: '/v1/me', headers: await bearer({ role }) });
      expect(res.statusCode, role).toBe(401);
      expect(json(res).code).toBe('invalid_token');
    }
  });

  it('rejects a token with no expiry', async () => {
    const res = await app.inject({ url: '/v1/me', headers: await bearer({ exp: null }) });
    expect(res.statusCode).toBe(401);
    expect(json(res).code).toBe('invalid_token');
  });

  it('rejects an expired token with a distinct code', async () => {
    const res = await app.inject({ url: '/v1/me', headers: await bearer({ exp: Math.floor(Date.now() / 1000) - 600 }) });
    expect(res.statusCode).toBe(401);
    expect(json(res).code).toBe('token_expired');
  });

  it('rejects a token from another issuer or for another audience', async () => {
    expect((await app.inject({ url: '/v1/me', headers: await bearer({ iss: 'https://evil.test/auth/v1' }) })).statusCode).toBe(401);
    expect((await app.inject({ url: '/v1/me', headers: await bearer({ aud: 'someone-else' }) })).statusCode).toBe(401);
  });

  it('rejects a token signed with a different key', async () => {
    const other = await generateKeyPair('ES256');
    const forged = await new SignJWT({ role: 'authenticated', aal: 'aal2' })
      .setProtectedHeader({ alg: 'ES256' })
      .setSubject('demo-cfo')
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime('1h')
      .sign(other.privateKey);
    const res = await app.inject({ url: '/v1/me', headers: { authorization: `Bearer ${forged}` } });
    expect(res.statusCode).toBe(401);
  });

  it('rejects an HS256 token and an unsigned token (algorithm confusion)', async () => {
    expect(OIDC_ALGORITHMS).not.toContain('HS256');
    const hs = await new SignJWT({ role: 'authenticated', aal: 'aal2' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('demo-cfo')
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('a-shared-secret-of-sufficient-length-123'));
    expect((await app.inject({ url: '/v1/me', headers: { authorization: `Bearer ${hs}` } })).statusCode).toBe(401);
    const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: 'demo-cfo', iss: ISSUER, aud: AUDIENCE, exp: 9999999999 })).toString('base64url')}.`;
    expect((await app.inject({ url: '/v1/me', headers: { authorization: `Bearer ${unsigned}` } })).statusCode).toBe(401);
  });

  it('takes the tenant only from the token or app_metadata, never from user_metadata', async () => {
    const adminSet = await app.inject({ url: '/v1/me', headers: await bearer({ app_metadata: { tenant: 'other-org' } }) });
    expect(adminSet.statusCode).toBe(403);
    expect(json(adminSet).code).toBe('unknown_tenant');
    const userSet = await app.inject({ url: '/v1/me', headers: await bearer({ user_metadata: { tenant: 'other-org' } }) });
    expect(userSet.statusCode).toBe(200);
  });

  it('gives a valid sign-in with no user record no access', async () => {
    const res = await app.inject({ url: '/v1/me', headers: await bearer({ sub: 'someone-new' }) });
    expect(res.statusCode).toBe(403);
    expect(json(res).code).toBe('unknown_user');
  });
});

describe('every protected route requires authentication', () => {
  it('answers 401 without a token and never leaks data', async () => {
    const protectedRoutes = allRoutes(conn.db).filter(r => r.auth === 'user');
    expect(protectedRoutes.length).toBeGreaterThan(3);
    for (const route of protectedRoutes) {
      const url = route.url.replace(/:\w+/g, '00000000-0000-0000-0000-000000000000');
      const res = await app.inject({ method: route.method.toUpperCase() as 'GET', url, payload: route.method === 'get' ? undefined : {} });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(401);
      expect(json(res).code).toBe('missing_token');
    }
  });

  it('keeps only the health and readiness probes public', () => {
    const open = allRoutes(conn.db).filter(r => r.auth === 'public').map(r => r.url);
    expect(open).toEqual(['/healthz', '/readyz']); // T-11: /readyz returns no data, only up or 503
  });
});

describe('server-side authorisation', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h.close();
  });

  it('reports the permissions the server grants in the active company, and none without one', async () => {
    const companies = json(await h.app.inject({ url: '/v1/companies', headers: await h.auth('demo-auditor') })).data as { id: string; code: string }[];
    const auditor = await h.auth('demo-auditor');
    expect(json(await h.app.inject({ url: '/v1/me', headers: auditor })).permissions).toEqual([]);
    const active = json(await h.app.inject({ url: '/v1/me', headers: { ...auditor, 'x-company-id': companies[0]!.id } }));
    expect(active.permissions).toEqual(['ADMIN', 'EXPORT', 'PRINT', 'VIEW']);
    expect(active.permissions).not.toContain('POST');
  });

  it('does not let a client-supplied role or header raise privileges', async () => {
    const companies = json(await h.app.inject({ url: '/v1/companies', headers: await h.auth('demo-procurement') })).data as { id: string }[];
    const res = await h.app.inject({
      url: '/v1/me',
      headers: { ...(await h.auth('demo-procurement')), 'x-company-id': companies[0]!.id, 'x-role': 'admin', 'x-user-role': 'cfo' }
    });
    expect(json(res).permissions).not.toContain('ADMIN');
    expect(json(res).permissions).not.toContain('POST');
  });

  it('denies a non-administrator creating a company', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/companies',
      headers: { ...(await h.auth('demo-finance')), 'idempotency-key': 'auth-test-1' },
      payload: { code: 'NEW-9', name: 'Not allowed Ltd', country: 'Oman', baseCurrency: 'OMR' }
    });
    expect(res.statusCode).toBe(403);
    expect(json(res).code).toBe('admin_required');
  });

  it('denies reading the audit trail without admin rights in the active company', async () => {
    const res = await h.app.inject({ url: '/v1/audit-log', headers: await h.auth('demo-finance') });
    expect(res.statusCode).toBe(403);
    expect(json(res).code).toBe('audit_access_denied');
  });
});

describe('company context (T-08)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h.close();
  });
  const companyIds = async () => {
    const list = json(await h.app.inject({ url: '/v1/companies', headers: await h.auth('demo-cfo') })).data as { id: string; code: string }[];
    return Object.fromEntries(list.map(c => [c.code, c.id])) as Record<string, string>;
  };

  it('scopes the audit trail to the active company, ignoring a different companyId in the query', async () => {
    const ids = await companyIds();
    const rename = await h.app.inject({
      method: 'PATCH',
      url: `/v1/companies/${ids['TECH-04']}`,
      headers: { ...(await h.auth('demo-cfo')), 'idempotency-key': 'company-context-1' },
      payload: { name: 'Renamed for the context test' }
    });
    expect(rename.statusCode).toBe(200);

    const auditor = await h.auth('demo-auditor'); // admin rights in every company, but not an organisation administrator
    const inHolding = json(await h.app.inject({ url: `/v1/audit-log?companyId=${ids['TECH-04']}`, headers: { ...auditor, 'x-company-id': ids['HOLD-01']! } }));
    expect(inHolding.data.some((e: { companyId: string }) => e.companyId === ids['TECH-04'])).toBe(false);

    const inTech = json(await h.app.inject({ url: '/v1/audit-log', headers: { ...auditor, 'x-company-id': ids['TECH-04']! } }));
    expect(inTech.data.length).toBeGreaterThan(0);
    expect(inTech.data.every((e: { companyId: string }) => e.companyId === ids['TECH-04'])).toBe(true);
  });

  it('refuses the audit trail with no active company, and a company the user does not belong to', async () => {
    const ids = await companyIds();
    const noCompany = await h.app.inject({ url: '/v1/audit-log', headers: await h.auth('demo-finance') });
    expect(json(noCompany).code).toBe('audit_access_denied');
    const other = await h.app.inject({ url: '/v1/me', headers: { ...(await h.auth('demo-finance')), 'x-company-id': ids['CON-03']! } });
    expect(other.statusCode).toBe(403);
    expect(json(other).code).toBe('company_not_allowed');
  });

  it('binds each request to the company the user names, one request at a time', async () => {
    const ids = await companyIds();
    const me = async (code: string) => json(await h.app.inject({ url: '/v1/me', headers: { ...(await h.auth('demo-coo')), 'x-company-id': ids[code]! } }));
    expect((await me('HOLD-01')).activeCompanyId).toBe(ids['HOLD-01']);
    expect((await me('IND-02')).activeCompanyId).toBe(ids['IND-02']);
  });
});
