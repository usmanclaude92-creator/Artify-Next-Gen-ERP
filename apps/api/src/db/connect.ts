import type { PGlite as PGliteType } from '@electric-sql/pglite';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import * as schema from './schema.ts';

/** Both drivers share this query API, so the rest of the code never needs to know which one is in use. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = PgDatabase<any, typeof schema>;

export interface Connection {
  db: Database;
  kind: 'postgres' | 'pglite';
  migrate(): Promise<void>;
  close(): Promise<void>;
}

const migrationsFolder = () => process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL('../../drizzle', import.meta.url));

/**
 * `postgres://user:pass@host:5432/db` connects to PostgreSQL (production, staging, docker compose).
 * `pglite://memory` or `pglite://./.data/dev` runs an embedded PostgreSQL with nothing to install:
 * used by tests and for a zero-setup local run.
 */
export interface ConnectOptions {
  /** Called when a PostgreSQL connection reports an error while idle (server restart, failover, network drop). */
  onConnectionError?: (error: Error & { code?: string }) => void;
}

export async function connect(url: string, options: ConnectOptions = {}): Promise<Connection> {
  if (url.startsWith('pglite://')) {
    const target = url.slice('pglite://'.length);
    const inMemory = target === 'memory' || target === '';
    // PGlite creates the data directory but not its parents.
    if (!inMemory) mkdirSync(dirname(target), { recursive: true });
    // Loaded only for pglite:// so a hosted PostgreSQL deployment never bundles or installs the embedded database.
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle: drizzlePglite } = await import('drizzle-orm/pglite');
    const { migrate: migratePglite } = await import('drizzle-orm/pglite/migrator');
    const client: PGliteType = new PGlite(inMemory ? undefined : target);
    await client.waitReady;
    const db = drizzlePglite(client, { schema });
    return {
      db: db as unknown as Database,
      kind: 'pglite',
      migrate: () => migratePglite(db, { migrationsFolder: migrationsFolder() }),
      close: () => client.close()
    };
  }
  const pool = new pg.Pool({ connectionString: url });
  // Without listeners an idle connection that the server drops (restart, failover) would crash the process.
  // The pool replaces broken connections on its own; we only need to report the error.
  const onError = options.onConnectionError ?? (error => console.error(`PostgreSQL connection error: ${error.message}`));
  pool.on('error', onError);
  pool.on('connect', client => client.on('error', onError));
  const db = drizzlePg(pool, { schema });
  return {
    db: db as unknown as Database,
    kind: 'postgres',
    migrate: () => migratePg(db, { migrationsFolder: migrationsFolder() }),
    close: () => pool.end()
  };
}
