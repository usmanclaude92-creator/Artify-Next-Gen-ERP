import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, parseTrustProxy } from './config.ts';
import { createWindowLimiter } from './rateLimit.ts';
import { startHarness, type Harness } from './test/harness.ts';

// Plan T-10 (audit F-017): requests are limited per client IP and per signed-in user, and X-Forwarded-For is only
// believed when the operator says a proxy is in front of the API.

const json = (res: { body: string }) => JSON.parse(res.body);
let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

describe('per-IP limit', () => {
  it('answers 429 with a problem document and Retry-After once the window is used up', async () => {
    h = await startHarness({ RATE_LIMIT_MAX: '3' });
    const call = () => h!.app.inject({ url: '/v1/me', remoteAddress: '10.0.0.1' });
    for (let i = 0; i < 3; i++) expect((await call()).statusCode).toBe(401);
    const limited = await call();
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['content-type']).toContain('application/problem+json');
    expect(json(limited)).toMatchObject({ code: 'rate_limited', status: 429 });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('counts each client address separately', async () => {
    h = await startHarness({ RATE_LIMIT_MAX: '2' });
    for (let i = 0; i < 3; i++) await h.app.inject({ url: '/v1/me', remoteAddress: '10.0.0.1' });
    expect((await h.app.inject({ url: '/v1/me', remoteAddress: '10.0.0.1' })).statusCode).toBe(429);
    expect((await h.app.inject({ url: '/v1/me', remoteAddress: '10.0.0.2' })).statusCode).toBe(401);
  });

  it('never limits the liveness probe', async () => {
    h = await startHarness({ RATE_LIMIT_MAX: '1' });
    for (let i = 0; i < 5; i++) expect((await h.app.inject({ url: '/healthz', remoteAddress: '10.0.0.1' })).statusCode).toBe(200);
  });

  it('ignores a forged X-Forwarded-For by default, so it cannot be used to dodge the limit', async () => {
    h = await startHarness({ RATE_LIMIT_MAX: '2' });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await h.app.inject({ url: '/v1/me', remoteAddress: '10.0.0.1', headers: { 'x-forwarded-for': `203.0.113.${i}` } })).statusCode);
    expect(statuses).toEqual([401, 401, 429, 429]);
  });

  it('believes X-Forwarded-For only from a trusted proxy (TRUST_PROXY=1)', async () => {
    h = await startHarness({ RATE_LIMIT_MAX: '2', TRUST_PROXY: '1' });
    const call = (client: string) => h!.app.inject({ url: '/v1/me', remoteAddress: '10.0.0.1', headers: { 'x-forwarded-for': client } });
    for (let i = 0; i < 3; i++) await call('203.0.113.7');
    expect((await call('203.0.113.7')).statusCode).toBe(429);
    expect((await call('203.0.113.8')).statusCode).toBe(401);
  });
});

describe('per-user limit', () => {
  it('limits a signed-in user across addresses, and not other users', async () => {
    h = await startHarness({ USER_RATE_LIMIT_MAX: '2' });
    const cfo = await h.auth('demo-cfo');
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await h.app.inject({ url: '/v1/me', headers: cfo, remoteAddress: `10.0.1.${i}` })).statusCode);
    expect(statuses).toEqual([200, 200, 429, 429]);
    const limited = await h.app.inject({ url: '/v1/me', headers: cfo, remoteAddress: '10.0.1.9' });
    expect(json(limited).code).toBe('rate_limited');
    expect(limited.headers['retry-after']).toBeTruthy();
    expect((await h.app.inject({ url: '/v1/me', headers: await h.auth('demo-ceo') })).statusCode).toBe(200);
  });
});

describe('window limiter', () => {
  it('resets after the window', () => {
    let t = 0;
    const limiter = createWindowLimiter(2, 1000, () => t);
    limiter.hit('u');
    limiter.hit('u');
    expect(() => limiter.hit('u')).toThrow(/Slow down/);
    t = 1001;
    expect(() => limiter.hit('u')).not.toThrow();
  });
});

describe('configuration', () => {
  const base = { DATABASE_URL: 'pglite://memory', AUTH_DEV_SECRET: 'a-development-secret-of-length-32!!' };
  it('trusts no proxy by default and parses hop counts and address lists', () => {
    expect(loadConfig({ ...base }).TRUST_PROXY).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('10.0.0.0/8, 172.16.0.0/12')).toEqual(['10.0.0.0/8', '172.16.0.0/12']);
  });

  it('has sensible default limits', () => {
    const c = loadConfig({ ...base });
    expect([c.RATE_LIMIT_MAX, c.RATE_LIMIT_WINDOW_SECONDS, c.USER_RATE_LIMIT_MAX]).toEqual([300, 60, 600]);
  });

  it('refuses TRUST_PROXY=true in production', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'x', OIDC_ISSUER: 'i', OIDC_AUDIENCE: 'a', OIDC_JWKS_URI: 'https://x.test/jwks', TRUST_PROXY: 'true' })
    ).toThrow(/TRUST_PROXY/);
    expect(loadConfig({ NODE_ENV: 'development', ...base, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
  });
});
