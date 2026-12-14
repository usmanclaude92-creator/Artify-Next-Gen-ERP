import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.ts';
import { createTokenVerifier } from '../auth.ts';
import { loadConfig, type Config } from '../config.ts';
import type { Connection } from '../db/connect.ts';
import { DEMO_USERS, seedDemo } from '../db/seed.ts';
import { signDevToken } from '../dev/tokens.ts';
import { freshDb } from './helpers.ts';

export const DEV_SECRET = 'test-secret-with-at-least-32-characters!!';

export interface Harness {
  app: FastifyInstance;
  conn: Connection;
  config: Config;
  /** Authorization header for a seeded demo persona, e.g. "demo-cfo". */
  auth(subject: string, opts?: { mfa?: boolean }): Promise<{ authorization: string }>;
  close(): Promise<void>;
}

/** The full API on an in-memory PostgreSQL with the demo tenant loaded. */
export async function startHarness(envOverrides: Record<string, string> = {}): Promise<Harness> {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'pglite://memory', AUTH_DEV_SECRET: DEV_SECRET, REQUIRE_MFA: 'true', ...envOverrides });
  const conn = await freshDb();
  await seedDemo(conn.db);
  const app = await buildApp({ config, db: conn.db, verify: createTokenVerifier(config) });
  await app.ready();
  return {
    app,
    conn,
    config,
    auth: async (subject, opts) => {
      const persona = DEMO_USERS.find(u => u.subject === subject);
      const token = await signDevToken(DEV_SECRET, { sub: subject, email: persona?.email, name: persona?.fullName, mfa: opts?.mfa });
      return { authorization: `Bearer ${token}` };
    },
    close: async () => {
      await app.close();
      await conn.close();
    }
  };
}
