import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type Connection } from './connect.ts';
import { writeAudit } from './audit.ts';
import { allocateNumber } from './numbering.ts';
import { auditLog, currencies, numberSeries, users } from './schema.ts';
import { createCompany, createTenant, createUser, freshDb } from '../test/helpers.ts';

let conn: Connection;
beforeAll(async () => {
  conn = await freshDb();
});
afterAll(async () => {
  await conn.close();
});

describe('migrations', () => {
  it('seed the supported currencies with their minor units', async () => {
    const rows = await conn.db.select().from(currencies);
    const decimals = Object.fromEntries(rows.map(r => [r.code, r.minorUnits]));
    expect(decimals).toMatchObject({ OMR: 3, BHD: 3, KWD: 3, JOD: 3, USD: 2, AED: 2, JPY: 0 });
  });

  it('can be applied twice without changing anything', async () => {
    await conn.migrate();
    expect((await conn.db.select().from(currencies)).length).toBe(13);
  });

  it('keep user emails unique per tenant, ignoring case', async () => {
    const tenant = await createTenant(conn.db, 'email-test');
    await createUser(conn.db, tenant.id, { subject: 'a', email: 'Nasser@Example.test' });
    await expect(createUser(conn.db, tenant.id, { subject: 'b', email: 'nasser@example.test' })).rejects.toThrow();
    const other = await createTenant(conn.db, 'email-test-2');
    await expect(createUser(conn.db, other.id, { subject: 'a', email: 'nasser@example.test' })).resolves.toBeTruthy();
  });
});

describe('audit log', () => {
  it('records an entry with before and after values', async () => {
    const tenant = await createTenant(conn.db, 'audit-1');
    await writeAudit(conn.db, { tenantId: tenant.id, actorLabel: 'Test User <t@example.test>', entity: 'company', entityId: 'c1', action: 'UPDATE', before: { name: 'A' }, after: { name: 'B' }, requestId: 'req-1' });
    const [row] = await conn.db.select().from(auditLog).where(eq(auditLog.tenantId, tenant.id));
    expect(row).toMatchObject({ entity: 'company', action: 'UPDATE', before: { name: 'A' }, after: { name: 'B' }, requestId: 'req-1' });
  });

  it('is append-only: update, delete and truncate are rejected by the database', async () => {
    const tenant = await createTenant(conn.db, 'audit-2');
    await writeAudit(conn.db, { tenantId: tenant.id, actorLabel: 'x', entity: 'e', entityId: '1', action: 'CREATE' });
    // Drizzle wraps the PostgreSQL error; the trigger's message is on `cause`.
    const appendOnly = { cause: { message: expect.stringMatching(/append-only/) } };
    await expect(conn.db.update(auditLog).set({ action: 'TAMPERED' }).where(eq(auditLog.tenantId, tenant.id))).rejects.toMatchObject(appendOnly);
    await expect(conn.db.delete(auditLog).where(eq(auditLog.tenantId, tenant.id))).rejects.toMatchObject(appendOnly);
    await expect(conn.db.execute(sql`TRUNCATE audit_log`)).rejects.toMatchObject(appendOnly);
    expect((await conn.db.select().from(auditLog).where(eq(auditLog.tenantId, tenant.id))).length).toBe(1);
  });

  it('is written in the same transaction as the change, so a rollback removes both', async () => {
    const tenant = await createTenant(conn.db, 'audit-3');
    await expect(
      conn.db.transaction(async tx => {
        await createUser(tx as never, tenant.id, { subject: 'will-roll-back' });
        await writeAudit(tx, { tenantId: tenant.id, actorLabel: 'x', entity: 'user', entityId: 'u', action: 'CREATE' });
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    expect(await conn.db.select().from(users).where(eq(users.tenantId, tenant.id))).toHaveLength(0);
    expect(await conn.db.select().from(auditLog).where(eq(auditLog.tenantId, tenant.id))).toHaveLength(0);
  });
});

describe('document numbering', () => {
  it('issues consecutive numbers in the agreed format', async () => {
    const tenant = await createTenant(conn.db, 'num-1');
    const company = await createCompany(conn.db, tenant.id);
    await conn.db.insert(numberSeries).values({ companyId: company.id, documentType: 'JV', prefix: 'JV', padding: 4, nextValue: 45 });
    expect(await allocateNumber(conn.db, company.id, 'JV', 2026)).toBe('JV-2026-0045');
    expect(await allocateNumber(conn.db, company.id, 'JV', 2026)).toBe('JV-2026-0046');
  });

  it('never hands out the same number twice under concurrent use', async () => {
    const tenant = await createTenant(conn.db, 'num-2');
    const company = await createCompany(conn.db, tenant.id);
    await conn.db.insert(numberSeries).values({ companyId: company.id, documentType: 'PO', prefix: 'PO', padding: 3 });
    const issued = await Promise.all(Array.from({ length: 12 }, () => conn.db.transaction(tx => allocateNumber(tx, company.id, 'PO'))));
    expect(new Set(issued).size).toBe(12);
    expect([...issued].sort()[0]).toBe('PO-001');
  });

  it('releases the number when the posting transaction rolls back (no gaps)', async () => {
    const tenant = await createTenant(conn.db, 'num-3');
    const company = await createCompany(conn.db, tenant.id);
    await conn.db.insert(numberSeries).values({ companyId: company.id, documentType: 'INV', prefix: 'INV', padding: 4 });
    await expect(
      conn.db.transaction(async tx => {
        expect(await allocateNumber(tx, company.id, 'INV')).toBe('INV-0001');
        throw new Error('posting failed');
      })
    ).rejects.toThrow();
    expect(await allocateNumber(conn.db, company.id, 'INV')).toBe('INV-0001');
  });

  it('fails clearly when a company has no series for the document type', async () => {
    const tenant = await createTenant(conn.db, 'num-4');
    const company = await createCompany(conn.db, tenant.id);
    await expect(allocateNumber(conn.db, company.id, 'NOPE')).rejects.toThrow(/No number series/);
  });
});

describe('embedded database on disk', () => {
  it('creates missing folders and keeps data between runs', async () => {
    const url = `pglite://${join(mkdtempSync(join(tmpdir(), 'artify-pglite-')), 'nested', 'dir', 'db')}`;
    const first = await connect(url);
    await first.migrate();
    await createTenant(first.db, 'persisted');
    await first.close();
    const second = await connect(url);
    await second.migrate();
    expect((await second.db.query.tenants.findFirst({ where: (t, { eq: same }) => same(t.code, 'persisted') }))?.name).toBe('persisted holding');
    await second.close();
  });
});

describe('connection errors', () => {
  it('reports an idle connection that the server drops instead of crashing the process', async () => {
    // Needs a real PostgreSQL server (set TEST_DATABASE_URL, as CI does); the embedded database has no pool to drop.
    const admin = process.env.TEST_DATABASE_URL;
    if (!admin) return;
    const errors: string[] = [];
    const connection = await connect(admin, { onConnectionError: error => errors.push(error.code ?? error.message) });
    await connection.db.execute(sql`select 1`); // opens one pooled connection
    const pid = (await connection.db.execute(sql`select pg_backend_pid() as pid`)) as unknown as { rows: { pid: number }[] };
    const killer = await connect(admin);
    await killer.db.execute(sql`select pg_terminate_backend(${pid.rows[0]!.pid})`);
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(errors).toContain('57P01');
    await expect(connection.db.execute(sql`select 1`)).resolves.toBeTruthy(); // the pool opens a fresh connection
    await killer.close();
    await connection.close();
  });
});
