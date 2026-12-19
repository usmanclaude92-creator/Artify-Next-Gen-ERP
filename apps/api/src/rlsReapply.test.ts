import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { assertRlsReady } from './db/rls.ts';
import { freshDb } from './test/helpers.ts';
import type { Connection } from './db/connect.ts';

// The security layer (RLS policies, guards, grants) can be rolled back by the down scripts and re-applied from the up files,
// and the database ends up exactly as it was (same policies, functions, triggers, privileges). This is what the Ecosystem rehearsal
// does on the real project (apps/api/rehearsal/run-rehearsal.sh --rollback).
const SECURITY_LAYER = readFileSync(new URL('../rehearsal/security-layer.txt', import.meta.url), 'utf8').split('\n').filter(l => l && !l.startsWith('#'));
const read = (dir: string, name: string, suffix: string) => readFileSync(new URL(`../${dir}/${name}${suffix}`, import.meta.url), 'utf8');
const statementsOf = (script: string) => (script.replace(/^--.*$/gm, '').match(/\s*[^;$]*\$\$[\s\S]*?\$\$[^;]*;|[^;]+;/g) ?? []).map(s => s.trim()).filter(Boolean);
const rows = (r: unknown) => (r as { rows: Record<string, unknown>[] }).rows;

let conn: Connection;
const run = async (script: string) => {
  for (const statement of statementsOf(script)) await conn.db.execute(sql.raw(statement));
};
const fingerprint = async () => {
  const out: string[] = [];
  for (const statement of statementsOf(readFileSync(new URL('../rehearsal/fingerprint.sql', import.meta.url), 'utf8'))) out.push(String(Object.values(rows(await conn.db.execute(sql.raw(statement)))[0]!)[0]));
  return out;
};

beforeAll(async () => {
  conn = await freshDb();
});
afterAll(async () => {
  await conn.close();
});

describe('security layer rollback and reapply', () => {
  it('has a down and an up file for every security migration', () => {
    expect(SECURITY_LAYER.length).toBe(25);
    for (const name of SECURITY_LAYER) {
      expect(() => read('rollback', name, '.down.sql'), name).not.toThrow();
      expect(() => read('drizzle', name, '.sql'), name).not.toThrow();
    }
  });

  it('removes the layer with the down scripts, newest first', async () => {
    const before = await fingerprint();
    expect(before.length).toBe(7);
    for (const name of [...SECURITY_LAYER].reverse()) await run(read('rollback', name, '.down.sql'));
    const during = await fingerprint();
    expect(during).not.toEqual(before);
    expect(rows(await conn.db.execute(sql`select count(*)::int as n from pg_policies where schemaname = 'public'`))[0]!.n).toBe(0);
    await expect(assertRlsReady(conn.db)).rejects.toThrow(/not enabled/);
    (globalThis as { __before?: string[] }).__before = before;
  });

  it('restores exactly the same layer by applying the up files again, oldest first', async () => {
    for (const name of SECURITY_LAYER) await run(read('drizzle', name, '.sql'));
    await expect(assertRlsReady(conn.db)).resolves.toBeUndefined();
    expect(await fingerprint()).toEqual((globalThis as { __before?: string[] }).__before);
  });
});
