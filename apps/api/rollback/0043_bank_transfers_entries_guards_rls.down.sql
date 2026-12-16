-- ROLLBACK for migration 0043_bank_transfers_entries_guards_rls (plan T-19d): removes the row-level security, grants and guards of
-- treasury settings, bank transfers and bank entries, and puts back the 0037 bank account and control line rules and the 0041
-- payment method rule. Run by hand, before the 0041 down script, with the owner's approval; the tables and their rows stay (see
-- 0042's down script). Put back first, cash accounts and cash payments would be refused by these older rules: close or export them.
DROP TRIGGER IF EXISTS payment_runs_kind_guard ON payment_runs;
DROP TRIGGER IF EXISTS cheque_books_kind_guard ON cheque_books;
DROP TRIGGER IF EXISTS bank_statements_kind_guard ON bank_statements;
DROP FUNCTION IF EXISTS treasury_bank_kind_guard();
DROP TRIGGER IF EXISTS bank_entry_lines_guard ON bank_entry_lines;
DROP FUNCTION IF EXISTS treasury_bank_entry_line_guard();
DROP TRIGGER IF EXISTS bank_entries_guard ON bank_entries;
DROP FUNCTION IF EXISTS treasury_bank_entry_guard();
DROP TRIGGER IF EXISTS bank_transfers_guard ON bank_transfers;
DROP FUNCTION IF EXISTS treasury_transfer_guard();
DROP TRIGGER IF EXISTS treasury_settings_guard ON treasury_settings;
DROP FUNCTION IF EXISTS treasury_settings_guard();
-- The bank account guard as 0037 made it.
CREATE OR REPLACE FUNCTION treasury_bank_account_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acc record;
  bank record;
  base_currency text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank account %: bank accounts are never deleted; close it instead', OLD.code USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) - 'name' - 'status' IS DISTINCT FROM to_jsonb(OLD) - 'name' - 'status' THEN
      RAISE EXCEPTION 'bank account %: only its name and status can change', OLD.code USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.status = 'CLOSED' AND NEW.status <> 'CLOSED' THEN
      RAISE EXCEPTION 'bank account % is closed; it is not reopened', OLD.code USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT company_id, is_active INTO bank FROM banks WHERE id = NEW.bank_id;
  IF bank.company_id IS DISTINCT FROM NEW.company_id OR NOT bank.is_active THEN
    RAISE EXCEPTION 'a bank account is opened with an active bank of its company' USING ERRCODE = 'check_violation';
  END IF;
  SELECT company_id, account_class::text AS account_class, is_reconcilable, is_active, control_kind::text AS control_kind, currency INTO acc FROM gl_accounts WHERE id = NEW.gl_account_id;
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = NEW.company_id;
  IF acc.company_id IS DISTINCT FROM NEW.company_id OR acc.account_class <> 'ASSET' OR NOT acc.is_reconcilable OR NOT acc.is_active
     OR (acc.control_kind IS NOT NULL AND acc.control_kind <> 'BANK')
     OR EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = NEW.gl_account_id)
     OR coalesce(trim(acc.currency), base_currency) <> trim(NEW.currency) THEN
    RAISE EXCEPTION 'a bank account is linked to an active, reconcilable asset posting account of its company in its currency' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
-- The control line guard as 0037 made it.
CREATE OR REPLACE FUNCTION p2p_control_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acc record;
  entry record;
  base_currency text;
BEGIN
  SELECT control_kind, currency, company_id INTO acc FROM gl_accounts WHERE id = NEW.account_id;
  IF acc.control_kind IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT voucher_type::text AS voucher_type, reversal_of, reference INTO entry FROM journal_entries WHERE id = NEW.entry_id;
  IF entry.reversal_of IS NOT NULL OR (acc.control_kind::text = 'AP' AND entry.voucher_type IN ('AP_INVOICE', 'PAYMENT'))
     OR (acc.control_kind::text = 'GRIR' AND entry.voucher_type IN ('GOODS_RECEIPT', 'AP_INVOICE'))
     OR (acc.control_kind::text = 'AR' AND entry.voucher_type IN ('AR_INVOICE', 'RECEIPT'))
     OR (acc.control_kind::text = 'BANK' AND entry.voucher_type IN ('PAYMENT', 'RECEIPT')) THEN
    RETURN NEW;
  END IF;
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = acc.company_id;
  IF acc.control_kind::text IN ('AP', 'AR') AND entry.voucher_type = 'FX_REVALUATION' AND entry.reference LIKE 'FXR-%'
     AND acc.currency IS NOT NULL AND trim(acc.currency) <> base_currency AND trim(NEW.currency) = base_currency THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'account is a % control account and is posted only from its sub-ledger', acc.control_kind USING ERRCODE = 'check_violation';
END;
$$;
-- The payment method guard as 0041 made it.
CREATE OR REPLACE FUNCTION treasury_payment_method_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run record;
  sba record;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.run_id IS NOT NULL THEN
    SELECT company_id, bank_account_id, payment_date, method::text AS method, status::text AS status, created_by INTO run FROM payment_runs WHERE id = NEW.run_id;
    IF run.company_id IS DISTINCT FROM NEW.company_id OR run.bank_account_id <> NEW.bank_account_id OR run.payment_date <> NEW.payment_date
       OR run.method <> NEW.method::text OR run.status <> 'DRAFT' OR run.created_by <> NEW.created_by THEN
      RAISE EXCEPTION 'a payment joins a draft run of its company with the run''s bank account, date, method and creator' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.method = 'CHEQUE' THEN
    IF NEW.supplier_bank_account_id IS NOT NULL OR NEW.bank_details_verified_at IS NOT NULL THEN
      RAISE EXCEPTION 'a cheque payment names no supplier bank account' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IN ('REVERSED', 'CANCELLED') THEN
    RETURN NEW;
  END IF;
  SELECT company_id, supplier_id, trim(currency) AS currency, is_active, verified_at INTO sba FROM supplier_bank_accounts WHERE id = NEW.supplier_bank_account_id;
  IF NEW.supplier_bank_account_id IS NULL OR sba.company_id IS DISTINCT FROM NEW.company_id OR sba.supplier_id <> NEW.supplier_id OR sba.currency <> trim(NEW.currency) THEN
    RAISE EXCEPTION 'a transfer names a bank account of its supplier in its currency (default D-153)' USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR (NEW.status = 'SUBMITTED' AND OLD.status = 'DRAFT')) AND (NOT sba.is_active OR sba.verified_at IS NULL) THEN
    RAISE EXCEPTION 'a transfer is made only to active supplier bank details verified by a second person (default D-153)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IN ('DRAFT', 'SUBMITTED') THEN
    IF NEW.bank_details_verified_at IS NOT NULL THEN
      RAISE EXCEPTION 'the verified bank details are recorded at approval' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IN ('APPROVED', 'POSTED') THEN
    IF NOT sba.is_active OR sba.verified_at IS NULL OR NEW.bank_details_verified_at IS DISTINCT FROM sba.verified_at THEN
      RAISE EXCEPTION 'supplier payment %: the supplier bank details changed or are no longer verified since approval (default D-153)', coalesce(NEW.number, 'draft') USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP POLICY IF EXISTS treasury_settings_read ON treasury_settings;
DROP POLICY IF EXISTS treasury_settings_insert ON treasury_settings;
DROP POLICY IF EXISTS treasury_settings_update ON treasury_settings;
DROP POLICY IF EXISTS bank_transfers_read ON bank_transfers;
DROP POLICY IF EXISTS bank_transfers_insert ON bank_transfers;
DROP POLICY IF EXISTS bank_transfers_update ON bank_transfers;
DROP POLICY IF EXISTS bank_entries_read ON bank_entries;
DROP POLICY IF EXISTS bank_entries_insert ON bank_entries;
DROP POLICY IF EXISTS bank_entries_update ON bank_entries;
DROP POLICY IF EXISTS bank_entry_lines_read ON bank_entry_lines;
DROP POLICY IF EXISTS bank_entry_lines_insert ON bank_entry_lines;
REVOKE ALL ON treasury_settings, bank_transfers, bank_entries, bank_entry_lines FROM afe_app;
ALTER TABLE treasury_settings DISABLE ROW LEVEL SECURITY;
ALTER TABLE bank_transfers DISABLE ROW LEVEL SECURITY;
ALTER TABLE bank_entries DISABLE ROW LEVEL SECURITY;
ALTER TABLE bank_entry_lines DISABLE ROW LEVEL SECURITY;
