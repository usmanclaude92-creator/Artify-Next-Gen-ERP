import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { assertRlsReady, withRls } from './db/rls.ts';
import { freshDb } from './test/helpers.ts';
import type { Connection } from './db/connect.ts';

// Plan T-09: the hand-run rollback script really returns the database to its state before 0003.
let conn: Connection;
const rows = (r: unknown) => (r as { rows: Record<string, unknown>[] }).rows;
// Newer migrations are rolled back first: 0039 (bank statement RLS), 0037 (treasury RLS), 0035 (foreign-currency sales guards), 0033 (CRM RLS), 0031 (dunning RLS), 0029 (quotations RLS), 0027 (credit notes RLS), 0025 (receipts RLS), 0023 (order-to-cash RLS), 0021 (foreign-currency guards), 0019 (service, inspection and close guards), 0017 (returns and notes RLS), 0015 (requisitions RLS), 0013 (procure-to-pay RLS), 0011 (finance configuration RLS), 0009 (ledger RLS) and 0006 (approval requests RLS) before 0003 (which owns the policy functions).
const DOWN = ['0053_users_branches_rls', '0049_bank_facilities_guards_rls', '0047_received_cheques_guards_rls', '0045_petty_cash_guards_rls', '0043_bank_transfers_entries_guards_rls', '0041_payment_run_guards_rls', '0039_bank_reconciliation_guards_rls', '0037_treasury_guards_rls', '0035_o2c_foreign_currency_guards', '0033_crm_guards_rls', '0031_o2c_dunning_rls', '0029_o2c_quotations_guards_rls', '0027_o2c_credit_notes_guards_rls', '0025_o2c_receipts_guards_rls', '0023_o2c_guards_rls', '0021_p2p_foreign_currency_rls', '0019_p2p_service_inspection_close_rls', '0017_p2p_returns_credit_notes_rls', '0015_p2p_requisitions_rls', '0013_p2p_guards_rls', '0011_finance_wave1_rls', '0009_finance_ledger_rls', '0006_approval_requests_rls', '0003_rls_tenant_isolation'].map(name => readFileSync(new URL(`../rollback/${name}.down.sql`, import.meta.url), 'utf8')).join('\n');

beforeAll(async () => {
  conn = await freshDb();
});
afterAll(async () => {
  await conn.close();
});

describe('rollback of 0003_rls_tenant_isolation', () => {
  it('is ready before the rollback', async () => {
    await expect(assertRlsReady(conn.db)).resolves.toBeUndefined();
  });

  it('removes policies, functions and RLS, and leaves the data and the (unused) role', async () => {
    // Split into statements; DO blocks and function bodies ($$ ... $$) are kept whole.
    const script = DOWN.replace(/^--.*$/gm, '');
    const statements = script.match(/\s*[^;$]*\$\$[\s\S]*?\$\$[^;]*;|[^;]+;/g) ?? [];
    expect(statements.length).toBeGreaterThan(30);
    for (const statement of statements) if (statement.trim()) await conn.db.execute(sql.raw(statement.trim()));
    expect(rows(await conn.db.execute(sql`select count(*)::int as n from pg_policies where schemaname = 'public'`))[0]!.n).toBe(0);
    expect(rows(await conn.db.execute(sql`select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'afe\\_%'`))[0]!.n).toBe(0);
    expect(rows(await conn.db.execute(sql`select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity`))[0]!.n).toBe(0);
    expect(rows(await conn.db.execute(sql`select count(*)::int as n from pg_roles where rolname = 'afe_app'`))[0]!.n).toBe(1);
    expect(rows(await conn.db.execute(sql`select count(*)::int as n from currencies`))[0]!.n).toBeGreaterThan(0);
  });

  it('makes the new API refuse to start afterwards, and afe_app no longer reads anything', async () => {
    await expect(assertRlsReady(conn.db)).rejects.toThrow(/not enabled/);
    const scope = { tenantId: '00000000-0000-4000-8000-000000000001', userId: '00000000-0000-4000-8000-000000000002', isTenantAdmin: true, companyIds: [] };
    await expect(withRls(conn.db, scope, tx => tx.execute(sql`select 1 from currencies`))).rejects.toThrow();
  });
});
