import { describe, expect, it, vi } from 'vitest';

const jwt = (claims: object) => `h.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.s`;

describe('createNeonAuthClient', () => {
  it('treats a 401 from the token call as signed out', async () => {
    vi.resetModules();
    vi.doMock('@neon/auth', () => ({ createAuthClient: () => ({ token: async () => { throw new Error('401'); }, signIn: { email: async () => ({}) }, signOut: async () => ({}) }) }));
    const { createNeonAuthClient } = await import('@/src/auth/authClient');
    const client = await createNeonAuthClient('https://auth.test/db/auth');
    expect(await client.getSession()).toBeNull();
  });

  it('returns the token with its expiry and caches it until near expiry', async () => {
    vi.resetModules();
    const exp = Math.floor(Date.now() / 1000) + 900;
    const token = vi.fn(async () => ({ data: { token: jwt({ sub: 'u1', email: 'a@b.test', exp }) } }));
    vi.doMock('@neon/auth', () => ({ createAuthClient: () => ({ token, signIn: { email: async () => ({}) }, signOut: async () => ({}) }) }));
    const { createNeonAuthClient } = await import('@/src/auth/authClient');
    const client = await createNeonAuthClient('https://auth.test/db/auth');
    const session = await client.getSession();
    expect(session).toMatchObject({ userId: 'u1', email: 'a@b.test', expiresAt: exp, aal: 'aal1' });
    await client.getSession();
    expect(token).toHaveBeenCalledTimes(1);
  });
});
