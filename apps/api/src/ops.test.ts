import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { buildApp } from './app.ts';
import { createTokenVerifier } from './auth.ts';
import { allPassed, EXPECTED_TABLES, expectedMigrationCount, verifyDatabase } from './ops/verifyRestore.ts';
import { startHarness, type Harness } from './test/harness.ts';
import { freshDb } from './test/helpers.ts';
import type { Connection } from './db/connect.ts';

// Plan T-11: readiness endpoint and the read-only restore verification.
const journal = fileURLToPath(new URL('../drizzle/meta/_journal.json', import.meta.url));
let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

describe('/readyz', () => {
  it('is ready when the database answers, with a request id and no secrets', async () => {
    const res = await h.app.inject({ url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ready', database: 'up' });
    expect(typeof res.json().latencyMs).toBe('number');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('answers 503 as a problem document, without detail, when the database is down', async () => {
    const down = new Proxy(h.conn.db, { get: (target, prop, receiver) => (prop === 'execute' ? () => Promise.reject(new Error('connection refused postgres://user:secret@host')) : Reflect.get(target, prop, receiver)) });
    const app = await buildApp({ config: h.config, db: down as typeof h.conn.db, verify: createTokenVerifier(h.config) });
    const res = await app.inject({ url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ code: 'database_unavailable', status: 503 });
    expect(res.body).not.toMatch(/secret|postgres:\/\//);
    await app.close();
  });

  it('answers 503 when the database is too slow', async () => {
    const slow = new Proxy(h.conn.db, { get: (target, prop, receiver) => (prop === 'execute' ? () => new Promise(() => undefined) : Reflect.get(target, prop, receiver)) });
    const { readyRoute } = await import('./routes/system.ts');
    const app = (await import('fastify')).default();
    const { registerRoutes } = await import('./route.ts');
    const { createWindowLimiter } = await import('./rateLimit.ts');
    registerRoutes(app, { config: h.config, db: slow as typeof h.conn.db, verify: createTokenVerifier(h.config), userLimiter: createWindowLimiter(10, 1000) } as never, [readyRoute(slow as typeof h.conn.db, 50)] as never);
    app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 500).send({ code: (error as { code?: string }).code }));
    const res = await app.inject({ url: '/readyz' });
    expect(res.statusCode).toBe(503);
    await app.close();
  });
});

describe('restore verification', () => {
  it('passes on a complete, migrated database', async () => {
    const checks = await verifyDatabase(h.conn.db, { expectedMigrations: expectedMigrationCount(journal) });
    expect(checks.filter(c => !c.ok)).toEqual([]);
    expect(allPassed(checks)).toBe(true);
  });

  it('lists every table of the schema, so the check cannot drift', async () => {
    const res = (await h.conn.db.execute(sql`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1`)) as unknown as { rows: { relname: string }[] };
    expect(res.rows.map(r => r.relname)).toEqual([...EXPECTED_TABLES].sort());
  });

  describe('detects a damaged restore', () => {
    let conn: Connection;
    beforeAll(async () => {
      conn = await freshDb();
    });
    afterAll(async () => {
      await conn.close();
    });
    const failing = async () => (await verifyDatabase(conn.db, { expectedMigrations: expectedMigrationCount(journal) })).filter(c => !c.ok).map(c => c.name);

    it('a missing migration', async () => {
      await conn.db.execute(sql`delete from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations)`);
      expect(await failing()).toContain('migrations applied');
    });
    it('a disabled audit trigger', async () => {
      await conn.db.execute(sql`alter table audit_log disable trigger audit_log_no_update_delete`);
      expect(await failing()).toContain('audit log is still append-only');
    });
    it('a missing table', async () => {
      await conn.db.execute(sql`drop table attachments`);
      expect(await failing()).toContain('tables present');
    });
  });
});

describe('privacy-safe logging', () => {
  it('keeps credentials, cookies and request bodies out of the log', async () => {
    const { default: Fastify } = await import('fastify');
    const { LOGGER_OPTIONS } = await import('./app.ts');
    let out = '';
    const app = Fastify({ logger: { ...LOGGER_OPTIONS, stream: { write: (line: string) => void (out += line) } } });
    app.post('/x', async (_req, reply) => reply.send({ ok: true }));
    await app.inject({ method: 'POST', url: '/x', headers: { authorization: 'Bearer SECRET-TOKEN', cookie: 'sid=SECRET-COOKIE', 'x-api-key': 'SECRET-KEY', 'content-type': 'application/json' }, payload: { password: 'SECRET-BODY', email: 'a@b.test' } });
    await app.close();
    expect(out).toContain('"url":"/x"');
    expect(out).not.toMatch(/SECRET-(TOKEN|COOKIE|KEY|BODY)|a@b\.test/);
  });
});
