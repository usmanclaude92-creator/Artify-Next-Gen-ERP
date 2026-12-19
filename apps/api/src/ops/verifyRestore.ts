import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/connect.ts';

// Plan T-11: read-only integrity checks for a database that was just restored from a backup (or is about to be trusted
// after a recovery). Every statement is a SELECT, so it is safe to run against any copy. It proves the restore is
// structurally complete; it does not prove business correctness (reconcile totals with the finance owner for that).

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

/** Tables every AFE database must have (kept in step with src/db/schema.ts by a test). */
export const EXPECTED_TABLES = ['ap_open_items', 'approval_requests', 'ar_open_items', 'attachments', 'audit_log', 'bank_account_signatories', 'bank_accounts', 'bank_entries', 'bank_entry_lines', 'bank_facilities', 'bank_instruments', 'bank_match_items', 'bank_matches', 'bank_reconciliations', 'bank_statement_formats', 'bank_statement_lines', 'bank_statements', 'bank_transfers', 'banks', 'branches', 'cheque_books', 'companies', 'crm_activities', 'crm_leads', 'crm_opportunities', 'currencies', 'customer_credit_note_lines', 'customer_credit_notes', 'customer_invoice_lines', 'customer_invoices', 'customer_receipts', 'customers', 'delivery_note_lines', 'delivery_notes', 'dunning_letters', 'dunning_runs', 'exchange_rates', 'facility_utilisation_notes', 'finance_dimensions', 'finance_settings', 'fiscal_periods', 'gl_accounts', 'goods_receipt_lines', 'goods_receipts', 'idempotency_keys', 'issued_cheques', 'journal_entries', 'journal_lines', 'lc_drawings', 'memberships', 'number_series', 'payment_allocations', 'payment_files', 'payment_runs', 'petty_cash_counts', 'petty_cash_funds', 'petty_cash_voucher_lines', 'petty_cash_vouchers', 'posting_events', 'procurement_settings', 'purchase_order_lines', 'purchase_orders', 'purchase_requisition_lines', 'purchase_requisitions', 'purchase_return_lines', 'purchase_returns', 'receipt_allocations', 'received_cheques', 'recurring_journals', 'sales_order_lines', 'sales_orders', 'sales_quotation_lines', 'sales_quotations', 'sales_settings', 'supplier_bank_accounts', 'supplier_credit_note_lines', 'supplier_credit_notes', 'supplier_invoice_lines', 'supplier_invoices', 'supplier_payments', 'suppliers', 'tax_codes', 'tenants', 'treasury_settings', 'users'];

const rows = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** Number of migrations the code expects, from the drizzle journal shipped next to the SQL files. */
export function expectedMigrationCount(journalPath: string): number {
  return (JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] }).entries.length;
}

export async function verifyDatabase(db: Database, opts: { expectedMigrations: number }): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  const run = async (name: string, fn: () => Promise<[boolean, string]>) => {
    try {
      const [ok, detail] = await fn();
      add(name, ok, detail);
    } catch (error) {
      add(name, false, `check could not run: ${(error as Error).message}`);
    }
  };

  await run('connection', async () => {
    await db.execute(sql`select 1`);
    return [true, 'database answers'];
  });

  await run('migrations applied', async () => {
    const [r] = rows<{ n: number }>(await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`));
    return [r!.n === opts.expectedMigrations, `${r!.n} applied, ${opts.expectedMigrations} expected`];
  });

  await run('tables present', async () => {
    const found = new Set(rows<{ relname: string }>(await db.execute(sql`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`)).map(r => r.relname));
    const missing = EXPECTED_TABLES.filter(t => !found.has(t));
    return [missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${EXPECTED_TABLES.length} tables`];
  });

  await run('audit log is still append-only', async () => {
    const found = rows<{ tgname: string }>(await db.execute(sql`select tgname from pg_trigger where tgrelid = 'public.audit_log'::regclass and not tgisinternal and tgenabled <> 'D'`)).map(r => r.tgname);
    const missing = ['audit_log_no_truncate', 'audit_log_no_update_delete'].filter(t => !found.includes(t));
    return [missing.length === 0, missing.length ? `missing or disabled triggers: ${missing.join(', ')}` : 'update, delete and truncate are rejected'];
  });

  await run('constraints validated', async () => {
    const [r] = rows<{ n: number }>(await db.execute(sql`select count(*)::int as n from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public' and not c.convalidated`));
    return [r!.n === 0, `${r!.n} unvalidated constraints`];
  });

  await run('no orphaned references', async () => {
    const [r] = rows<{ n: number }>(
      await db.execute(sql`select (
        (select count(*) from companies c left join tenants t on t.id = c.tenant_id where t.id is null) +
        (select count(*) from users u left join tenants t on t.id = u.tenant_id where t.id is null) +
        (select count(*) from memberships m left join users u on u.id = m.user_id where u.id is null) +
        (select count(*) from memberships m left join companies c on c.id = m.company_id where c.id is null) +
        (select count(*) from audit_log a left join tenants t on t.id = a.tenant_id where t.id is null)
      )::int as n`)
    );
    return [r!.n === 0, `${r!.n} orphaned rows`];
  });

  await run('audit log readable and ordered', async () => {
    const [r] = rows<{ n: number; max: string | null }>(await db.execute(sql`select count(*)::int as n, max(id)::text as max from audit_log`));
    return [true, `${r!.n} rows, last id ${r!.max ?? 'none'} (record this number before and after a restore: it must not go backwards)`];
  });

  await run('reference data', async () => {
    const [r] = rows<{ n: number }>(await db.execute(sql`select count(*)::int as n from currencies`));
    return [r!.n > 0, `${r!.n} currencies`];
  });

  return checks;
}

export const allPassed = (checks: Check[]) => checks.every(c => c.ok);
