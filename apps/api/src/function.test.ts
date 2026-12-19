import { describe, expect, it } from 'vitest';

describe('Neon Function entry point', () => {
  it('serves the API through a fetch handler', async () => {
    Object.assign(process.env, { DATABASE_URL: 'pglite://memory', AUTO_MIGRATE: 'true', AUTH_DEV_SECRET: 'x'.repeat(32), NODE_ENV: 'test' });
    const { default: handler } = await import('./function.ts');
    const health = await handler.fetch(new Request('https://fn.test/healthz'));
    expect(health.status).toBe(200);
    const me = await handler.fetch(new Request('https://fn.test/v1/me'));
    expect(me.status).toBe(401);
    expect(((await me.json()) as { code: string }).code).toBe('missing_token');
    const spec = await handler.fetch(new Request('https://fn.test/openapi.json'));
    expect(((await spec.json()) as { openapi: string }).openapi).toBe('3.1.0');
  }, 60_000);
});
