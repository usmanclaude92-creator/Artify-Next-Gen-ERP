-- ROLLBACK for migration 0021_p2p_foreign_currency_rls (plan T-17f). Run by hand with the owner's approval, BEFORE the 0019,
-- 0017, 0015, 0013, 0011, 0009, 0006 and 0003 down scripts. Removes the T-17f guards and grants and puts the earlier versions of
-- the line and control-line guards back. The backfilled values stay. Do not run it while a foreign-currency purchase order
-- exists: the earlier rules do not know foreign-currency documents. Also delete the 0021 row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS ap_open_items_fx_guard ON ap_open_items;
DROP TRIGGER IF EXISTS supplier_invoices_fx_guard ON supplier_invoices;
DROP TRIGGER IF EXISTS goods_receipts_fx_guard ON goods_receipts;
DROP TRIGGER IF EXISTS purchase_orders_fx_guard ON purchase_orders;
DROP FUNCTION IF EXISTS p2p_open_item_fx_guard();
DROP FUNCTION IF EXISTS p2p_document_fx_guard();
DROP FUNCTION IF EXISTS p2p_po_fx_guard();
CREATE OR REPLACE FUNCTION p2p_receipt_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  head record;
  pl record;
BEGIN
  SELECT status, company_id, po_id, created_by INTO head FROM goods_receipts WHERE id = coalesce(NEW.receipt_id, OLD.receipt_id);
  IF head.status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'the lines of a goods receipt that is no longer a draft cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.company_id IS DISTINCT FROM head.company_id THEN
    RAISE EXCEPTION 'a document line must belong to its document''s company' USING ERRCODE = 'check_violation';
  END IF;
  SELECT po_id, line_type, inspection_required INTO pl FROM purchase_order_lines WHERE id = NEW.po_line_id;
  IF pl.po_id IS DISTINCT FROM head.po_id THEN
    RAISE EXCEPTION 'a receipt line must be on the receipt''s purchase order' USING ERRCODE = 'check_violation';
  END IF;
  IF pl.line_type = 'SERVICE' AND NEW.quantity_rejected <> 0 THEN
    RAISE EXCEPTION 'a service confirmation has no rejected quantity' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF (pl.inspection_required AND NEW.inspection <> 'PENDING') OR (NOT pl.inspection_required AND NEW.inspection <> 'NOT_REQUIRED') OR NEW.inspected_by IS NOT NULL THEN
      RAISE EXCEPTION 'a receipt line starts pending inspection exactly when its purchase order line needs inspection' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'value') IS DISTINCT FROM (to_jsonb(OLD) - 'value') THEN
    IF (to_jsonb(NEW) - 'value' - 'quantity_accepted' - 'quantity_rejected' - 'inspection' - 'inspection_note' - 'inspected_by' - 'inspected_by_label' - 'inspected_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'value' - 'quantity_accepted' - 'quantity_rejected' - 'inspection' - 'inspection_note' - 'inspected_by' - 'inspected_by_label' - 'inspected_at') THEN
      RAISE EXCEPTION 'document lines are replaced, not edited' USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.inspection <> 'PENDING' OR NEW.inspection <> 'INSPECTED' OR NEW.inspected_by IS NULL OR NEW.inspected_at IS NULL THEN
      RAISE EXCEPTION 'only a line pending inspection can be inspected, once' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.inspected_by = head.created_by THEN
      RAISE EXCEPTION 'the inspector must not be the person who recorded the receipt' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.quantity_accepted + NEW.quantity_rejected <> OLD.quantity_accepted + OLD.quantity_rejected THEN
      RAISE EXCEPTION 'an inspection splits the delivered quantity; it cannot change it' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION p2p_document_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  head_status p2p_document_status;
  head_company uuid;
  head_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'goods_receipt_lines' THEN
    head_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.receipt_id ELSE NEW.receipt_id END;
    SELECT status, company_id INTO head_status, head_company FROM goods_receipts WHERE id = head_id;
  ELSE
    head_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.invoice_id ELSE NEW.invoice_id END;
    SELECT status, company_id INTO head_status, head_company FROM supplier_invoices WHERE id = head_id;
  END IF;
  IF head_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'the lines of a % that is no longer a draft cannot change', replace(TG_TABLE_NAME, '_lines', '') USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.company_id IS DISTINCT FROM head_company THEN
    RAISE EXCEPTION 'a document line must belong to its document''s company' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'value' - 'clearing' IS DISTINCT FROM to_jsonb(OLD) - 'value' - 'clearing' THEN
    RAISE EXCEPTION 'document lines are replaced, not edited' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION p2p_control_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kind control_kind;
  entry record;
BEGIN
  SELECT control_kind INTO kind FROM gl_accounts WHERE id = NEW.account_id;
  IF kind IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT voucher_type::text AS voucher_type, reversal_of INTO entry FROM journal_entries WHERE id = NEW.entry_id;
  IF entry.reversal_of IS NOT NULL OR (kind = 'AP' AND entry.voucher_type = 'AP_INVOICE')
     OR (kind = 'GRIR' AND entry.voucher_type IN ('GOODS_RECEIPT', 'AP_INVOICE')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'account is a % control account and is posted only from its sub-ledger', kind USING ERRCODE = 'check_violation';
END;
$$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE UPDATE (currency, exchange_rate, base_gross_total) ON purchase_orders FROM afe_app;
    REVOKE UPDATE (received_base, cleared_base) ON purchase_order_lines FROM afe_app;
    REVOKE UPDATE (exchange_rate) ON goods_receipts FROM afe_app;
    REVOKE UPDATE (base_value) ON goods_receipt_lines FROM afe_app;
    REVOKE UPDATE (exchange_rate, base_gross) ON supplier_invoices FROM afe_app;
    REVOKE UPDATE (clearing_base) ON supplier_invoice_lines FROM afe_app;
  END IF;
END $$;
