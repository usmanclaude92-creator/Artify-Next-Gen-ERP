-- ROLLBACK for migration 0025_o2c_receipts_guards_rls (plan T-18c). Run by hand with the owner's approval, BEFORE the 0023 down
-- script and the 0024 one. Removes the receipt and allocation policies, grants and guards, and puts the 0023 open-item guard and
-- control-line guard back (RECEIPT vouchers can then no longer post to AR control). The tables and their rows stay. Also delete the
-- 0025 row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS receipt_allocations_guard ON receipt_allocations;
DROP TRIGGER IF EXISTS customer_receipts_guard ON customer_receipts;
DROP FUNCTION IF EXISTS o2c_allocation_guard();
DROP FUNCTION IF EXISTS o2c_receipt_guard();
DROP POLICY IF EXISTS customer_receipts_read ON customer_receipts;
DROP POLICY IF EXISTS customer_receipts_insert ON customer_receipts;
DROP POLICY IF EXISTS customer_receipts_update ON customer_receipts;
DROP POLICY IF EXISTS receipt_allocations_read ON receipt_allocations;
DROP POLICY IF EXISTS receipt_allocations_insert ON receipt_allocations;
DROP POLICY IF EXISTS receipt_allocations_update ON receipt_allocations;
ALTER TABLE customer_receipts DISABLE ROW LEVEL SECURITY;
ALTER TABLE receipt_allocations DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON customer_receipts, receipt_allocations FROM afe_app;
    REVOKE UPDATE (settled_amount) ON ar_open_items FROM afe_app;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION o2c_open_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT status, company_id, customer_id, currency, gross_total INTO inv FROM customer_invoices WHERE id = NEW.invoice_id;
    IF inv.status IS DISTINCT FROM 'POSTED' OR inv.company_id <> NEW.company_id OR inv.customer_id <> NEW.customer_id OR trim(inv.currency) <> trim(NEW.currency)
       OR inv.gross_total <> NEW.amount OR NEW.base_amount <> NEW.amount THEN
      RAISE EXCEPTION 'an AR open item is opened for a posted invoice, with its customer, currency and gross' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'OPEN' OR to_jsonb(NEW) - 'status' IS DISTINCT FROM to_jsonb(OLD) - 'status' THEN
    RAISE EXCEPTION 'an AR open item changes only from OPEN to CLOSED or REVERSED' USING ERRCODE = 'restrict_violation';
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
     OR (acc.control_kind::text = 'AR' AND entry.voucher_type = 'AR_INVOICE') THEN
    RETURN NEW;
  END IF;
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = acc.company_id;
  IF acc.control_kind::text = 'AP' AND entry.voucher_type = 'FX_REVALUATION' AND entry.reference LIKE 'FXR-%'
     AND acc.currency IS NOT NULL AND trim(acc.currency) <> base_currency AND trim(NEW.currency) = base_currency THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'account is a % control account and is posted only from its sub-ledger', acc.control_kind USING ERRCODE = 'check_violation';
END;
$$;
