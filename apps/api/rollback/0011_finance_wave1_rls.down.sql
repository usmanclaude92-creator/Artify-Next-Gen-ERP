-- ROLLBACK for migration 0011_finance_wave1_rls (plan T-16b, d, e, g, h). Run by hand with the owner's approval, BEFORE the
-- 0009, 0006 and 0003 down scripts. Removes the policies, grants and guards on the finance configuration and restores the 0008
-- journal-line guard. The tables and their rows stay. Also delete the 0011 row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS fiscal_periods_guard ON fiscal_periods;
DROP TRIGGER IF EXISTS gl_accounts_guard ON gl_accounts;
DROP FUNCTION IF EXISTS finance_period_guard();
DROP FUNCTION IF EXISTS finance_account_guard();
CREATE OR REPLACE FUNCTION finance_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry_status journal_status;
  entry_company uuid;
  account_company uuid;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT status INTO entry_status FROM journal_entries WHERE id = OLD.entry_id;
    IF entry_status = 'POSTED' THEN
      RAISE EXCEPTION 'lines of a posted journal cannot be changed or deleted' USING ERRCODE = 'restrict_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
  END IF;
  SELECT status, company_id INTO entry_status, entry_company FROM journal_entries WHERE id = NEW.entry_id;
  IF entry_status = 'POSTED' THEN
    RAISE EXCEPTION 'lines cannot be added to a posted journal' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id INTO account_company FROM gl_accounts WHERE id = NEW.account_id;
  IF NEW.company_id IS DISTINCT FROM entry_company OR account_company IS DISTINCT FROM entry_company THEN
    RAISE EXCEPTION 'a journal line must belong to the journal''s company and use an account of that company' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
DROP POLICY IF EXISTS finance_dimensions_read ON finance_dimensions;
DROP POLICY IF EXISTS finance_dimensions_insert ON finance_dimensions;
DROP POLICY IF EXISTS finance_dimensions_update ON finance_dimensions;
DROP POLICY IF EXISTS finance_settings_read ON finance_settings;
DROP POLICY IF EXISTS finance_settings_insert ON finance_settings;
DROP POLICY IF EXISTS finance_settings_update ON finance_settings;
DROP POLICY IF EXISTS exchange_rates_read ON exchange_rates;
DROP POLICY IF EXISTS exchange_rates_insert ON exchange_rates;
DROP POLICY IF EXISTS exchange_rates_update ON exchange_rates;
DROP POLICY IF EXISTS tax_codes_read ON tax_codes;
DROP POLICY IF EXISTS tax_codes_insert ON tax_codes;
DROP POLICY IF EXISTS tax_codes_update ON tax_codes;
DROP POLICY IF EXISTS recurring_journals_read ON recurring_journals;
DROP POLICY IF EXISTS recurring_journals_insert ON recurring_journals;
DROP POLICY IF EXISTS recurring_journals_update ON recurring_journals;
DROP POLICY IF EXISTS gl_accounts_insert ON gl_accounts;
DROP POLICY IF EXISTS gl_accounts_update ON gl_accounts;
DROP POLICY IF EXISTS fiscal_periods_insert ON fiscal_periods;
DROP POLICY IF EXISTS fiscal_periods_update ON fiscal_periods;
ALTER TABLE finance_dimensions DISABLE ROW LEVEL SECURITY;
ALTER TABLE finance_settings DISABLE ROW LEVEL SECURITY;
ALTER TABLE exchange_rates DISABLE ROW LEVEL SECURITY;
ALTER TABLE tax_codes DISABLE ROW LEVEL SECURITY;
ALTER TABLE recurring_journals DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON finance_dimensions, finance_settings, exchange_rates, tax_codes, recurring_journals FROM afe_app;
    REVOKE INSERT, UPDATE ON gl_accounts, fiscal_periods FROM afe_app;
  END IF;
END $$;
