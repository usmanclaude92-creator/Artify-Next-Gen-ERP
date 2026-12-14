import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../db/connect.ts';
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
