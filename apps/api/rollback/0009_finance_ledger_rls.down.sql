-- ROLLBACK for migration 0009_finance_ledger_rls (plan T-16a). Run by hand with the owner's approval, BEFORE the 0006 and 0003 down scripts.
-- Removes the policies, turns RLS off and revokes the grants on the ledger tables. The tables and their rows stay.
-- Also delete the 0009 row from drizzle.__drizzle_migrations (the latest row) so drizzle can re-apply it later.
DROP POLICY IF EXISTS gl_accounts_read ON gl_accounts;
DROP POLICY IF EXISTS journal_entries_read ON journal_entries;
DROP POLICY IF EXISTS journal_entries_insert ON journal_entries;
DROP POLICY IF EXISTS journal_entries_update ON journal_entries;
DROP POLICY IF EXISTS journal_lines_read ON journal_lines;
DROP POLICY IF EXISTS journal_lines_insert ON journal_lines;
ALTER TABLE gl_accounts DISABLE ROW LEVEL SECURITY;
ALTER TABLE journal_entries DISABLE ROW LEVEL SECURITY;
ALTER TABLE journal_lines DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON gl_accounts, journal_entries, journal_lines FROM afe_app;
  END IF;
END $$;
