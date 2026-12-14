import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { connect, type Connection } from '../db/connect.ts';
import { companies, memberships, tenants, users } from '../db/schema.ts';

/**
 * A fresh database with every migration applied. By default an in-memory embedded PostgreSQL.
 * With TEST_DATABASE_URL set (a PostgreSQL server you can create databases on) the same tests run
 * against that server instead, each file in its own throwaway database. CI does both.
 */
export async function freshDb(): Promise<Connection> {
  const admin = process.env.TEST_DATABASE_URL;
  if (!admin) {
    const connection = await connect('pglite://memory');
    await connection.migrate();
    return connection;
  }
  const name = `artify_test_${randomBytes(6).toString('hex')}`;
  const adminPool = new pg.Pool({ connectionString: admin });
  await adminPool.query(`CREATE DATABASE ${name}`);
  const url = new URL(admin);
  url.pathname = `/${name}`;
  // DROP DATABASE ... WITH (FORCE) at teardown makes the server send "terminating connection" (57P01) to
  // connections the pool has just closed; that is expected here. Anything else is still reported.
  const connection = await connect(url.toString(), {
    onConnectionError: error => {
      if (error.code !== '57P01') console.error(`PostgreSQL connection error: ${error.message}`);
    }
  });
  await connection.migrate();
  const closeConnection = connection.close;
  return {
    ...connection,
    close: async () => {
      await closeConnection();
      await adminPool.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await adminPool.end();
    }
  };
}

export async function createTenant(db: Connection['db'], code = 'demo') {
  const [tenant] = await db.insert(tenants).values({ code, name: `${code} holding` }).returning();
  return tenant!;
}

export async function createCompany(db: Connection['db'], tenantId: string, code = 'HOLD-01', baseCurrency = 'OMR') {
  const [company] = await db.insert(companies).values({ tenantId, code, name: `${code} company`, country: 'Oman', baseCurrency }).returning();
  return company!;
}

export async function createUser(
  db: Connection['db'],
  tenantId: string,
  opts: { subject?: string; email?: string; fullName?: string; isTenantAdmin?: boolean } = {}
) {
  const subject = opts.subject ?? `sub-${Math.abs(hash(opts.email ?? Math.random().toString()))}`;
  const [user] = await db
    .insert(users)
    .values({ tenantId, subject, email: opts.email ?? `${subject}@example.test`, fullName: opts.fullName ?? subject, isTenantAdmin: opts.isTenantAdmin ?? false })
    .returning();
  return user!;
}

export async function addMembership(db: Connection['db'], userId: string, companyId: string, roles: string[], approvalLimit: string | null = null) {
  await db.insert(memberships).values({ userId, companyId, roles, approvalLimit });
}

function hash(value: string): number {
  let h = 0;
  for (const ch of value) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return h;
}
