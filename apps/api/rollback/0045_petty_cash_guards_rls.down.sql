-- ROLLBACK for migration 0045_petty_cash_guards_rls (plan T-19e): removes the row-level security, grants and guards of petty cash
-- funds, vouchers, voucher lines and counts, and puts back the 0043 treasury settings and control line rules. Run by hand, before
-- the 0044 down script, with the owner's approval; the tables and their rows stay (see 0044's down script).
DROP TRIGGER IF EXISTS bank_entries_petty_cash_guard ON bank_entries;
DROP TRIGGER IF EXISTS supplier_payments_petty_cash_guard ON supplier_payments;
DROP FUNCTION IF EXISTS petty_cash_account_use_guard();
DROP TRIGGER IF EXISTS bank_transfers_petty_cash_guard ON bank_transfers;
DROP FUNCTION IF EXISTS petty_cash_transfer_guard();
DROP TRIGGER IF EXISTS petty_cash_counts_guard ON petty_cash_counts;
DROP FUNCTION IF EXISTS petty_cash_count_guard();
DROP TRIGGER IF EXISTS petty_cash_voucher_lines_guard ON petty_cash_voucher_lines;
DROP FUNCTION IF EXISTS petty_cash_voucher_line_guard();
DROP TRIGGER IF EXISTS petty_cash_vouchers_guard ON petty_cash_vouchers;
DROP FUNCTION IF EXISTS petty_cash_voucher_guard();
DROP TRIGGER IF EXISTS petty_cash_funds_guard ON petty_cash_funds;
DROP FUNCTION IF EXISTS petty_cash_fund_guard();
DROP FUNCTION IF EXISTS petty_cash_is_member(uuid, uuid);
DROP FUNCTION IF EXISTS petty_cash_submitted(uuid, uuid);
DROP FUNCTION IF EXISTS petty_cash_gl_balance(uuid);
-- The treasury settings guard as 0043 made it.
CREATE OR REPLACE FUNCTION treasury_settings_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'treasury settings are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id) THEN
    RAISE EXCEPTION 'treasury settings stay with their company' USING ERRCODE = 'restrict_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM gl_accounts a
     WHERE a.id IN (NEW.charges_account_id, NEW.interest_account_id)
       AND (a.company_id <> NEW.company_id OR NOT a.is_active OR a.control_kind IS NOT NULL OR EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = a.id))) THEN
    RAISE EXCEPTION 'the charges and interest accounts are active posting accounts of the company that are no control account (default D-158)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
-- The control line guard as 0043 made it.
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
     OR (acc.control_kind::text = 'BANK' AND entry.voucher_type IN ('PAYMENT', 'RECEIPT', 'BANK_TRANSFER', 'BANK_ENTRY')) THEN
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
REVOKE UPDATE (petty_cash_difference_account_id) ON treasury_settings FROM afe_app;
DROP POLICY IF EXISTS petty_cash_funds_read ON petty_cash_funds;
DROP POLICY IF EXISTS petty_cash_funds_insert ON petty_cash_funds;
DROP POLICY IF EXISTS petty_cash_funds_update ON petty_cash_funds;
DROP POLICY IF EXISTS petty_cash_vouchers_read ON petty_cash_vouchers;
DROP POLICY IF EXISTS petty_cash_vouchers_insert ON petty_cash_vouchers;
DROP POLICY IF EXISTS petty_cash_vouchers_update ON petty_cash_vouchers;
DROP POLICY IF EXISTS petty_cash_voucher_lines_read ON petty_cash_voucher_lines;
DROP POLICY IF EXISTS petty_cash_voucher_lines_insert ON petty_cash_voucher_lines;
DROP POLICY IF EXISTS petty_cash_counts_read ON petty_cash_counts;
DROP POLICY IF EXISTS petty_cash_counts_insert ON petty_cash_counts;
DROP POLICY IF EXISTS petty_cash_counts_update ON petty_cash_counts;
REVOKE ALL ON petty_cash_funds, petty_cash_vouchers, petty_cash_voucher_lines, petty_cash_counts FROM afe_app;
ALTER TABLE petty_cash_funds DISABLE ROW LEVEL SECURITY;
ALTER TABLE petty_cash_vouchers DISABLE ROW LEVEL SECURITY;
ALTER TABLE petty_cash_voucher_lines DISABLE ROW LEVEL SECURITY;
ALTER TABLE petty_cash_counts DISABLE ROW LEVEL SECURITY;
