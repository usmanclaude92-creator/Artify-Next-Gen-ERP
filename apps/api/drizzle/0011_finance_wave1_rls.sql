-- Plan T-16b, d, e, g, h: row-level security, grants and integrity rules for the finance configuration. Same model as 0003 and 0009.
-- Not applied to any hosted database.
ALTER TABLE finance_dimensions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE finance_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE exchange_rates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tax_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE recurring_journals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Reading and maintaining the active company's configuration. Nothing is ever deleted by request handlers.
CREATE POLICY finance_dimensions_read ON finance_dimensions FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY finance_dimensions_insert ON finance_dimensions FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY finance_dimensions_update ON finance_dimensions FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY finance_settings_read ON finance_settings FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY finance_settings_insert ON finance_settings FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY finance_settings_update ON finance_settings FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY exchange_rates_read ON exchange_rates FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY exchange_rates_insert ON exchange_rates FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY exchange_rates_update ON exchange_rates FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY tax_codes_read ON tax_codes FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY tax_codes_insert ON tax_codes FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY tax_codes_update ON tax_codes FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY recurring_journals_read ON recurring_journals FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY recurring_journals_insert ON recurring_journals FOR INSERT TO afe_app
  WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY recurring_journals_update ON recurring_journals FOR UPDATE TO afe_app
  USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
-- Chart maintenance (T-16e): accounts are added and described; code, class, parent and company never change through the API.
CREATE POLICY gl_accounts_insert ON gl_accounts FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY gl_accounts_update ON gl_accounts FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
-- Period control (T-16b): a new fiscal year is added and periods are closed, reopened and locked in the active company.
CREATE POLICY fiscal_periods_insert ON fiscal_periods FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id) AND status = 'OPEN');
--> statement-breakpoint
CREATE POLICY fiscal_periods_update ON fiscal_periods FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants: only the columns each action needs.
GRANT SELECT ON finance_dimensions, finance_settings, exchange_rates, tax_codes, recurring_journals TO afe_app;
--> statement-breakpoint
GRANT INSERT ON finance_dimensions, finance_settings, exchange_rates, tax_codes, recurring_journals, gl_accounts, fiscal_periods TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, is_active) ON finance_dimensions TO afe_app;
--> statement-breakpoint
GRANT UPDATE (retained_earnings_account_id, fx_gain_loss_account_id, updated_at) ON finance_settings TO afe_app;
--> statement-breakpoint
GRANT UPDATE (rate, created_by, created_by_label, created_at) ON exchange_rates TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, is_active, effective_to) ON tax_codes TO afe_app;
--> statement-breakpoint
GRANT UPDATE (next_run_date, is_active, last_run_at) ON recurring_journals TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, name_ar, description, is_reconcilable, is_active) ON gl_accounts TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, status_changed_by, status_changed_at, status_note) ON fiscal_periods TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON finance_dimensions, finance_settings, exchange_rates, tax_codes, recurring_journals FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. A locked period never changes for request handlers (hard close, default D-31); its dates and company never change at all.
CREATE FUNCTION finance_period_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.fiscal_year <> OLD.fiscal_year OR NEW.period_no <> OLD.period_no
     OR NEW.starts_on <> OLD.starts_on OR NEW.ends_on <> OLD.ends_on THEN
    RAISE EXCEPTION 'the dates of fiscal period %-% cannot be changed', OLD.fiscal_year, OLD.period_no USING ERRCODE = 'restrict_violation';
  END IF;
  IF current_user = 'afe_app' AND OLD.status = 'LOCKED' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'fiscal period %-% is locked and cannot be reopened', OLD.fiscal_year, OLD.period_no USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER fiscal_periods_guard BEFORE UPDATE ON fiscal_periods FOR EACH ROW EXECUTE FUNCTION finance_period_guard();
--> statement-breakpoint

-- 4. Chart rules (default D-35): a sub-account is in its parent's company and class, and never hangs under an account with
-- postings; an account with a balance is not deactivated; code, class, parent and company stay as they are once lines exist.
CREATE FUNCTION finance_account_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent record;
  net numeric;
BEGIN
  IF NEW.parent_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.parent_id IS DISTINCT FROM OLD.parent_id) THEN
    SELECT company_id, account_class INTO parent FROM gl_accounts WHERE id = NEW.parent_id;
    IF NOT FOUND OR parent.company_id <> NEW.company_id OR parent.account_class <> NEW.account_class THEN
      RAISE EXCEPTION 'account % must be in the company and class of its parent', NEW.code USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_id = NEW.parent_id AND e.status = 'POSTED') THEN
      RAISE EXCEPTION 'account % cannot be a sub-account of an account with postings', NEW.code USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.code <> OLD.code OR NEW.account_class <> OLD.account_class OR NEW.company_id <> OLD.company_id OR NEW.parent_id IS DISTINCT FROM OLD.parent_id)
       AND EXISTS (SELECT 1 FROM journal_lines WHERE account_id = OLD.id) THEN
      RAISE EXCEPTION 'account % has journal lines; its code, class, parent and company cannot change', OLD.code USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.is_active AND NOT NEW.is_active THEN
      SELECT coalesce(sum(l.base_debit - l.base_credit), 0) INTO net
        FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_id = OLD.id AND e.status = 'POSTED';
      IF net <> 0 THEN
        RAISE EXCEPTION 'account % has a balance of % and cannot be deactivated', OLD.code, net USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER gl_accounts_guard BEFORE INSERT OR UPDATE ON gl_accounts FOR EACH ROW EXECUTE FUNCTION finance_account_guard();
--> statement-breakpoint

-- 5. Journal lines (replaces the 0008 function): also, dimensions belong to the journal's company and are of the right kind, and
-- an intercompany counterparty is another company of the same tenant.
CREATE OR REPLACE FUNCTION finance_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry_status journal_status;
  entry_company uuid;
  entry_tenant uuid;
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
  SELECT status, company_id, tenant_id INTO entry_status, entry_company, entry_tenant FROM journal_entries WHERE id = NEW.entry_id;
  IF entry_status = 'POSTED' THEN
    RAISE EXCEPTION 'lines cannot be added to a posted journal' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id INTO account_company FROM gl_accounts WHERE id = NEW.account_id;
  IF NEW.company_id IS DISTINCT FROM entry_company OR account_company IS DISTINCT FROM entry_company THEN
    RAISE EXCEPTION 'a journal line must belong to the journal''s company and use an account of that company' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.cost_center_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM finance_dimensions d WHERE d.id = NEW.cost_center_id AND d.company_id = entry_company AND d.kind = 'COST_CENTER') THEN
    RAISE EXCEPTION 'the cost centre of a journal line must be a cost centre of the journal''s company' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.profit_center_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM finance_dimensions d WHERE d.id = NEW.profit_center_id AND d.company_id = entry_company AND d.kind = 'PROFIT_CENTER') THEN
    RAISE EXCEPTION 'the profit centre of a journal line must be a profit centre of the journal''s company' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.counterparty_company_id IS NOT NULL AND (NEW.counterparty_company_id = entry_company
     OR NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = NEW.counterparty_company_id AND c.tenant_id = entry_tenant)) THEN
    RAISE EXCEPTION 'an intercompany counterparty must be another company of the same organisation' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
