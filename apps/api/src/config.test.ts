import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

describe('configuration', () => {
  it('requires a database url', () => {
    expect(() => loadConfig({ AUTH_DEV_SECRET: 'x'.repeat(32) })).toThrow(/DATABASE_URL/);
  });
  it('refuses the development secret in production', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', AUTH_DEV_SECRET: 'x'.repeat(32), OIDC_ISSUER: 'https://i', OIDC_AUDIENCE: 'a', OIDC_JWKS_URI: 'https://i/jwks' })
    ).toThrow(/AUTH_DEV_SECRET must not be set in production/);
  });
  it('requires the identity provider settings in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x' })).toThrow(/OIDC_ISSUER/);
  });
  it('needs some way to verify tokens outside production too', () => {
    expect(() => loadConfig({ DATABASE_URL: 'pglite://memory' })).toThrow(/OIDC_\* variables or AUTH_DEV_SECRET/);
  });
  it('turns multi-factor on by default in production only', () => {
    const prod = loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', OIDC_ISSUER: 'https://i', OIDC_AUDIENCE: 'a', OIDC_JWKS_URI: 'https://i/jwks' });
    const dev = loadConfig({ DATABASE_URL: 'pglite://memory', AUTH_DEV_SECRET: 'x'.repeat(32) });
    expect([prod.REQUIRE_MFA, dev.REQUIRE_MFA]).toEqual([true, false]);
  });
  it('splits CORS origins', () => {
    expect(loadConfig({ DATABASE_URL: 'pglite://memory', AUTH_DEV_SECRET: 'x'.repeat(32), CORS_ORIGINS: 'https://a.test, https://b.test' }).CORS_ORIGINS).toEqual(['https://a.test', 'https://b.test']);
  });
});
