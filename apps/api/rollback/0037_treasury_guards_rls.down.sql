-- ROLLBACK for migration 0037_treasury_guards_rls (plan T-19a). Run by hand with the owner's approval, BEFORE the 0036 down script.
-- Removes the treasury policies, grants and guards and puts back the earlier rules: the 0013 open-item and control-marker guards,
-- the 0035 control-line guard (PAYMENT vouchers can then no longer post to AP control) and the 0025 receipt guard (receipts can then
-- no longer go to a BANK account). Unmark BANK accounts by hand first (UPDATE gl_accounts SET control_kind = NULL WHERE
-- control_kind = 'BANK') and only once no AP open item is settled. The tables and their rows stay. Also delete the 0037 row from
-- drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS payment_allocations_guard ON payment_allocations;
DROP TRIGGER IF EXISTS supplier_payments_guard ON supplier_payments;
DROP TRIGGER IF EXISTS bank_account_signatories_guard ON bank_account_signatories;
DROP TRIGGER IF EXISTS bank_accounts_guard ON bank_accounts;
DROP TRIGGER IF EXISTS banks_guard ON banks;
DROP FUNCTION IF EXISTS treasury_payment_line_guard();
DROP FUNCTION IF EXISTS treasury_payment_guard();
DROP FUNCTION IF EXISTS treasury_signatory_guard();
DROP FUNCTION IF EXISTS treasury_member_name(uuid, uuid);
DROP FUNCTION IF EXISTS treasury_bank_account_guard();
DROP FUNCTION IF EXISTS treasury_bank_guard();
DROP POLICY IF EXISTS banks_read ON banks;
DROP POLICY IF EXISTS banks_insert ON banks;
DROP POLICY IF EXISTS banks_update ON banks;
DROP POLICY IF EXISTS bank_accounts_read ON bank_accounts;
DROP POLICY IF EXISTS bank_accounts_insert ON bank_accounts;
DROP POLICY IF EXISTS bank_accounts_update ON bank_accounts;
DROP POLICY IF EXISTS bank_account_signatories_read ON bank_account_signatories;
DROP POLICY IF EXISTS bank_account_signatories_insert ON bank_account_signatories;
DROP POLICY IF EXISTS bank_account_signatories_update ON bank_account_signatories;
DROP POLICY IF EXISTS supplier_payments_read ON supplier_payments;
DROP POLICY IF EXISTS supplier_payments_insert ON supplier_payments;
DROP POLICY IF EXISTS supplier_payments_update ON supplier_payments;
DROP POLICY IF EXISTS payment_allocations_read ON payment_allocations;
DROP POLICY IF EXISTS payment_allocations_insert ON payment_allocations;
DROP POLICY IF EXISTS payment_allocations_update ON payment_allocations;
ALTER TABLE banks DISABLE ROW LEVEL SECURITY;
ALTER TABLE bank_accounts DISABLE ROW LEVEL SECURITY;
ALTER TABLE bank_account_signatories DISABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_payments DISABLE ROW LEVEL SECURITY;
ALTER TABLE payment_allocations DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON banks, bank_accounts, bank_account_signatories, supplier_payments, payment_allocations FROM afe_app;
    REVOKE UPDATE (settled_amount) ON ap_open_items FROM afe_app;
    REVOKE UPDATE (control_kind) ON gl_accounts FROM afe_app;
  END IF;
END $$;
DROP TRIGGER IF EXISTS ap_open_items_guard ON ap_open_items;
CREATE OR REPLACE FUNCTION p2p_open_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'OPEN' OR to_jsonb(NEW) - 'status' IS DISTINCT FROM to_jsonb(OLD) - 'status' THEN
    RAISE EXCEPTION 'an AP open item changes only from OPEN to CLOSED or REVERSED' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ap_open_items_guard BEFORE UPDATE ON ap_open_items FOR EACH ROW EXECUTE FUNCTION p2p_open_item_guard();
CREATE OR REPLACE FUNCTION p2p_control_kind_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous control_kind;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    previous := OLD.control_kind;
  END IF;
  IF current_user = 'afe_app' AND NEW.control_kind IS DISTINCT FROM previous THEN
    RAISE EXCEPTION 'account %: the control-account marker is set by configuration only', NEW.code USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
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
  IF entry.reversal_of IS NOT NULL OR (acc.control_kind::text = 'AP' AND entry.voucher_type = 'AP_INVOICE')
     OR (acc.control_kind::text = 'GRIR' AND entry.voucher_type IN ('GOODS_RECEIPT', 'AP_INVOICE'))
     OR (acc.control_kind::text = 'AR' AND entry.voucher_type IN ('AR_INVOICE', 'RECEIPT')) THEN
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
CREATE OR REPLACE FUNCTION o2c_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acc record;
  changed text;
  allocated numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'customer receipt % is %; it cannot be deleted', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT company_id, account_class::text AS account_class, is_reconcilable, is_active, control_kind INTO acc FROM gl_accounts WHERE id = NEW.bank_account_id;
  IF acc.company_id IS DISTINCT FROM NEW.company_id OR acc.account_class <> 'ASSET' OR NOT acc.is_reconcilable OR NOT acc.is_active OR acc.control_kind IS NOT NULL THEN
    RAISE EXCEPTION 'a receipt is received into an active bank or cash account of its company' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.number IS NOT NULL OR NEW.allocated_amount <> 0 THEN
      RAISE EXCEPTION 'a new receipt is a draft with no number and nothing allocated' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by OR NEW.customer_id <> OLD.customer_id THEN
    RAISE EXCEPTION 'customer receipt %: the company, customer and creator cannot change', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NOT NULL AND NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'customer receipt %: its number cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NULL AND NEW.number IS NOT NULL AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'POSTED') THEN
    RAISE EXCEPTION 'a receipt number is allocated only when the receipt posts' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'customer receipt % is %; it cannot change', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'POSTED' THEN
    IF NEW.status NOT IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'customer receipt % is posted; reverse it instead', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW)) WHERE key NOT IN ('status', 'reversal_journal_id', 'allocated_amount') AND value IS DISTINCT FROM to_jsonb(OLD)->key;
    IF changed IS NOT NULL THEN
      RAISE EXCEPTION 'customer receipt % is posted; % cannot change', OLD.number, changed USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status = 'REVERSED' AND (NEW.reversal_journal_id IS NULL OR NEW.allocated_amount <> 0) THEN
      RAISE EXCEPTION 'customer receipt % is reversed by a reversal journal, after its allocations are released', OLD.number USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.allocated_amount <> 0 THEN
    RAISE EXCEPTION 'only a posted receipt can be allocated' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO allocated FROM receipt_allocations WHERE receipt_id = NEW.id AND released_at IS NULL;
  IF NEW.allocated_amount <> allocated THEN
    RAISE EXCEPTION 'customer receipt %: the allocated amount must equal its allocations in force', coalesce(NEW.number, 'draft') USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'POSTED' AND (NEW.journal_id IS NULL OR NEW.number IS NULL) THEN
    RAISE EXCEPTION 'a customer receipt cannot be posted without its number and journal' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
