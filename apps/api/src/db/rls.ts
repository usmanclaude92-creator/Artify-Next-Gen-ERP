import { sql } from 'drizzle-orm';
import type { Database } from './connect.ts';

// Row-level security context (plan T-09, migration 0003_rls_tenant_isolation). The API authenticates on its privileged
// connection, then runs each request's queries through withRls: a transaction that switches to the afe_app role (which
// cannot bypass RLS) and sets the request context from the server-authorised session. See docs/security/tenant-isolation-rls.md.

export const RLS_ROLE = 'afe_app';

/** Tables that must have RLS enabled; assertRlsReady checks them at start-up. */
export const RLS_TABLES = ['tenants', 'users', 'companies', 'memberships', 'fiscal_periods', 'number_series', 'audit_log', 'idempotency_keys', 'attachments', 'currencies', 'approval_requests', 'gl_accounts', 'journal_entries', 'journal_lines', 'finance_dimensions', 'finance_settings', 'exchange_rates', 'tax_codes', 'recurring_journals', 'suppliers', 'procurement_settings', 'purchase_orders', 'purchase_order_lines', 'goods_receipts', 'goods_receipt_lines', 'supplier_invoices', 'supplier_invoice_lines', 'ap_open_items', 'posting_events', 'purchase_requisitions', 'purchase_requisition_lines', 'purchase_returns', 'purchase_return_lines', 'supplier_credit_notes', 'supplier_credit_note_lines', 'customers', 'sales_settings', 'sales_orders', 'sales_order_lines', 'delivery_notes', 'delivery_note_lines', 'customer_invoices', 'customer_invoice_lines', 'ar_open_items', 'customer_receipts', 'receipt_allocations', 'customer_credit_notes', 'customer_credit_note_lines', 'sales_quotations', 'sales_quotation_lines', 'dunning_runs', 'dunning_letters', 'crm_leads', 'crm_opportunities', 'crm_activities', 'banks', 'bank_accounts', 'bank_account_signatories', 'supplier_payments', 'payment_allocations', 'bank_statement_formats', 'bank_statements', 'bank_statement_lines', 'bank_matches', 'bank_match_items', 'bank_reconciliations', 'supplier_bank_accounts', 'payment_runs', 'cheque_books', 'issued_cheques', 'payment_files', 'treasury_settings', 'bank_transfers', 'bank_entries', 'bank_entry_lines', 'petty_cash_funds', 'petty_cash_vouchers', 'petty_cash_voucher_lines', 'petty_cash_counts', 'received_cheques', 'bank_facilities', 'facility_utilisation_notes', 'bank_instruments', 'lc_drawings', 'branches'];

export interface RlsScope {
  tenantId: string;
  userId: string;
  isTenantAdmin: boolean;
  /** Every company the user belongs to (from the database, never from the request). */
  companyIds: string[];
  /** The active company, already validated against the memberships. */
  companyId?: string;
}

const PROBE_DONE = new Error('SET ROLE probe finished');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs `fn` in a transaction restricted to `scope`. Everything `fn` reads or writes goes through the RLS policies. */
export async function withRls<T>(db: Database, scope: RlsScope, fn: (tx: Database) => Promise<T>): Promise<T> {
  const ids = [scope.tenantId, scope.userId, ...scope.companyIds, ...(scope.companyId ? [scope.companyId] : [])];
  if (!ids.every(id => UUID.test(id))) throw new Error('Invalid identifier in the request scope');
  return db.transaction(async tx => {
    await tx.execute(
      sql`select set_config('app.tenant_id', ${scope.tenantId}, true),
                 set_config('app.user_id', ${scope.userId}, true),
                 set_config('app.is_tenant_admin', ${scope.isTenantAdmin ? 'true' : 'false'}, true),
                 set_config('app.company_ids', ${scope.companyIds.join(',')}, true),
                 set_config('app.company_id', ${scope.companyId ?? ''}, true)`
    );
    await tx.execute(sql.raw(`set local role ${RLS_ROLE}`));
    return fn(tx as unknown as Database);
  });
}

/** Fails fast when the isolation migration has not been applied, instead of serving requests without it. */
export async function assertRlsReady(db: Database): Promise<void> {
  const role = await db.execute(sql`select rolbypassrls, rolsuper from pg_roles where rolname = ${RLS_ROLE}`);
  const roleRows = (role as unknown as { rows: { rolbypassrls: boolean; rolsuper: boolean }[] }).rows;
  if (roleRows.length === 0) throw new Error(`Row-level security is not set up: role ${RLS_ROLE} is missing. Apply migration 0003_rls_tenant_isolation.`);
  if (roleRows[0]!.rolbypassrls || roleRows[0]!.rolsuper) throw new Error(`Role ${RLS_ROLE} must not be able to bypass row-level security.`);
  // The connecting role must be allowed to switch to afe_app: try it, inside a transaction that is rolled back.
  try {
    await db.transaction(async tx => {
      await tx.execute(sql.raw(`set local role ${RLS_ROLE}`));
      await tx.execute(sql`select 1`);
      throw PROBE_DONE;
    });
  } catch (error) {
    if (error !== PROBE_DONE) {
      throw new Error(`The connecting database role cannot switch to ${RLS_ROLE} (SET ROLE failed). Grant it: GRANT ${RLS_ROLE} TO <connecting role>.`, { cause: error });
    }
  }
  const tables = await db.execute(sql`select relname from pg_class where relkind = 'r' and relrowsecurity and relname in (${sql.join(RLS_TABLES.map(t => sql`${t}`), sql`, `)})`);
  const enabled = new Set((tables as unknown as { rows: { relname: string }[] }).rows.map(r => r.relname));
  const missing = RLS_TABLES.filter(t => !enabled.has(t));
  if (missing.length) throw new Error(`Row-level security is not enabled on: ${missing.join(', ')}. Apply migration 0003_rls_tenant_isolation.`);
}
