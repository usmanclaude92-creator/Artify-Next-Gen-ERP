import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { AppError } from '../errors.ts';
import { defineRoute } from '../route.ts';

export const healthRoute = (db: Database) =>
  defineRoute({
    method: 'get',
    url: '/healthz',
    tag: 'System',
    summary: 'Liveness and database check',
    auth: 'public',
    rateLimit: false,
    success: { status: 200, schema: z.object({ status: z.literal('ok'), database: z.literal('up') }) },
    handler: async () => {
      await db.execute(sql`select 1`);
      return { status: 'ok' as const, database: 'up' as const };
    }
  });

/** Readiness for uptime monitors and load balancers: 200 only when the database answers within the time limit. */
export const readyRoute = (db: Database, timeoutMs = 2000) =>
  defineRoute({
    method: 'get',
    url: '/readyz',
    tag: 'System',
    summary: 'Readiness: the database answers within a time limit (503 otherwise)',
    auth: 'public',
    success: { status: 200, schema: z.object({ status: z.literal('ready'), database: z.literal('up'), latencyMs: z.number() }) },
    handler: async () => {
      const started = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          db.execute(sql`select 1`),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
          })
        ]);
      } catch {
        // No detail to the caller: the reason is in the server log through the 503 below, without connection strings.
        throw new AppError(503, 'database_unavailable', 'The database is not available');
      } finally {
        clearTimeout(timer);
      }
      return { status: 'ready' as const, database: 'up' as const, latencyMs: Date.now() - started };
    }
  });
