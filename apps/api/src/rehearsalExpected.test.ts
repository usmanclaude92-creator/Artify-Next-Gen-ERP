import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { freshDb } from './test/helpers.ts';
import type { Connection } from './db/connect.ts';

// The Ecosystem rehearsal compares the real database with rehearsal/expected-state.txt. This keeps that file in step with the
// migrations: when you add one, regenerate it (see the header of run-rehearsal.sh) or this test fails.
let conn: Connection;
beforeAll(async () => {
  conn = await freshDb();
});
afterAll(async () => {
  await conn.close();
});

describe('rehearsal expected state', () => {
  it('matches a freshly migrated database', async () => {
    const statements = readFileSync(new URL('../rehearsal/state.sql', import.meta.url), 'utf8').replace(/^--.*$/gm, '').split(/;\s*$/m).map(s => s.trim()).filter(Boolean);
    const lines: string[] = [];
    for (const statement of statements) lines.push(String(Object.values(((await conn.db.execute(sql.raw(statement))) as unknown as { rows: Record<string, unknown>[] }).rows[0]!)[0]));
    const actual = lines.filter(l => !l.startsWith('connecting role:') && !l.startsWith('row counts:')).join('\n') + '\n';
    expect(actual).toBe(readFileSync(new URL('../rehearsal/expected-state.txt', import.meta.url), 'utf8'));
  });
});
