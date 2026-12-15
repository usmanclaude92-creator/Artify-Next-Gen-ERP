-- Plan T-17f (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-76 to D-85): grants, backfill and integrity rules for
-- purchases in a foreign currency. No new table. Not applied to any hosted database.

-- 1. Backfill the base-currency columns added by 0020: every existing document is in the base currency, so its base values are
-- its own values. The P2P guards would refuse these updates on posted and closed documents, so they are switched off for the
-- backfill only (the migration runs as the table owner, in one transaction).
ALTER TABLE purchase_orders DISABLE TRIGGER USER;
--> statement-breakpoint
ALTER TABLE purchase_order_lines DISABLE TRIGGER USER;
--> statement-breakpoint
ALTER TABLE goods_receipt_lines DISABLE TRIGGER USER;
--> statement-breakpoint
ALTER TABLE supplier_invoices DISABLE TRIGGER USER;
--> statement-breakpoint
ALTER TABLE supplier_invoice_lines DISABLE TRIGGER USER;
--> statement-breakpoint
UPDATE purchase_orders SET base_gross_total = gross_total WHERE base_gross_total IS NULL;
--> statement-breakpoint
UPDATE purchase_order_lines SET received_base = received_value, cleared_base = cleared_value;
--> statement-breakpoint
UPDATE goods_receipt_lines SET base_value = value;
--> statement-breakpoint
UPDATE supplier_invoices SET base_gross = stated_gross WHERE base_gross IS NULL;
--> statement-breakpoint
UPDATE supplier_invoice_lines SET clearing_base = clearing;
--> statement-breakpoint
ALTER TABLE purchase_orders ENABLE TRIGGER USER;
--> statement-breakpoint
ALTER TABLE purchase_order_lines ENABLE TRIGGER USER;
--> statement-breakpoint
ALTER TABLE goods_receipt_lines ENABLE TRIGGER USER;
--> statement-breakpoint
ALTER TABLE supplier_invoices ENABLE TRIGGER USER;
--> statement-breakpoint
ALTER TABLE supplier_invoice_lines ENABLE TRIGGER USER;
--> statement-breakpoint

-- 2. Grants: the rates and base values are written by drafting, posting and reversing; a draft order takes its new supplier's
-- currency when the supplier is changed.
GRANT UPDATE (currency, exchange_rate, base_gross_total) ON purchase_orders TO afe_app;
--> statement-breakpoint
GRANT UPDATE (received_base, cleared_base) ON purchase_order_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (exchange_rate) ON goods_receipts TO afe_app;
--> statement-breakpoint
GRANT UPDATE (base_value) ON goods_receipt_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (exchange_rate, base_gross) ON supplier_invoices TO afe_app;
--> statement-breakpoint
GRANT UPDATE (clearing_base) ON supplier_invoice_lines TO afe_app;
--> statement-breakpoint

-- 3. Purchase orders: an order in the base currency has rate 1 and its base gross is its gross; an order in another currency has
-- a positive rate and a base gross (D-76, D-77). Once the order leaves DRAFT, its rate and base gross are fixed.
CREATE FUNCTION p2p_po_fx_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  base_currency text;
BEGIN
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = NEW.company_id;
  IF trim(NEW.currency) = base_currency AND (NEW.exchange_rate <> 1 OR NEW.base_gross_total IS DISTINCT FROM NEW.gross_total) THEN
    RAISE EXCEPTION 'an order in the base currency has rate 1 and its base gross equals its gross' USING ERRCODE = 'check_violation';
  END IF;
  IF trim(NEW.currency) <> base_currency AND (NEW.exchange_rate <= 0 OR NEW.base_gross_total IS NULL) THEN
    RAISE EXCEPTION 'an order in a foreign currency needs its rate and base gross' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'DRAFT' AND (NEW.exchange_rate <> OLD.exchange_rate OR NEW.base_gross_total IS DISTINCT FROM OLD.base_gross_total) THEN
    RAISE EXCEPTION 'purchase order % is no longer a draft; its rate and base gross cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_orders_fx_guard BEFORE INSERT OR UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION p2p_po_fx_guard();
--> statement-breakpoint

-- 4. Receipts and invoices are in their order's currency; in the base currency their rate is 1 (D-78, D-79).
CREATE FUNCTION p2p_document_fx_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  po record;
BEGIN
  SELECT trim(p.currency) AS currency, trim(c.base_currency) AS base INTO po FROM purchase_orders p JOIN companies c ON c.id = p.company_id WHERE p.id = NEW.po_id;
  IF TG_TABLE_NAME = 'supplier_invoices' AND trim(to_jsonb(NEW)->>'currency') IS DISTINCT FROM po.currency THEN
    RAISE EXCEPTION 'a supplier invoice is in its purchase order''s currency' USING ERRCODE = 'check_violation';
  END IF;
  IF po.currency = po.base AND NEW.exchange_rate <> 1 THEN
    RAISE EXCEPTION 'a document in the base currency has rate 1' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.exchange_rate <= 0 THEN
    RAISE EXCEPTION 'an exchange rate is positive' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipts_fx_guard BEFORE INSERT OR UPDATE ON goods_receipts FOR EACH ROW EXECUTE FUNCTION p2p_document_fx_guard();
--> statement-breakpoint
CREATE TRIGGER supplier_invoices_fx_guard BEFORE INSERT OR UPDATE ON supplier_invoices FOR EACH ROW EXECUTE FUNCTION p2p_document_fx_guard();
--> statement-breakpoint

-- 5. An invoice's AP open item is in the invoice's currency, for its gross and its base gross (D-80).
CREATE FUNCTION p2p_open_item_fx_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv record;
BEGIN
  IF NEW.invoice_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT currency, stated_gross, base_gross INTO inv FROM supplier_invoices WHERE id = NEW.invoice_id;
  IF trim(NEW.currency) <> trim(inv.currency) OR NEW.amount <> inv.stated_gross OR NEW.base_amount IS DISTINCT FROM inv.base_gross THEN
    RAISE EXCEPTION 'an invoice''s open item carries the invoice''s currency, gross and base gross' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ap_open_items_fx_guard BEFORE INSERT ON ap_open_items FOR EACH ROW EXECUTE FUNCTION p2p_open_item_fx_guard();
--> statement-breakpoint

-- 6. Document lines: while the document is a draft, receipt lines may also take their base value and invoice lines their base
-- clearing (both set by posting).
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
  IF (to_jsonb(NEW) - 'value' - 'base_value') IS DISTINCT FROM (to_jsonb(OLD) - 'value' - 'base_value') THEN
    IF (to_jsonb(NEW) - 'value' - 'base_value' - 'quantity_accepted' - 'quantity_rejected' - 'inspection' - 'inspection_note' - 'inspected_by' - 'inspected_by_label' - 'inspected_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'value' - 'base_value' - 'quantity_accepted' - 'quantity_rejected' - 'inspection' - 'inspection_note' - 'inspected_by' - 'inspected_by_label' - 'inspected_at') THEN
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
--> statement-breakpoint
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
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'value' - 'clearing' - 'clearing_base' IS DISTINCT FROM to_jsonb(OLD) - 'value' - 'clearing' - 'clearing_base' THEN
    RAISE EXCEPTION 'document lines are replaced, not edited' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 7. AP control accounts kept in a foreign currency are revalued (D-38, D-83): besides its sub-ledger, the system revaluation
-- (FX_REVALUATION, reference FXR-<period>) may post base-currency lines to them. Base-currency AP and GR/IR are never revalued.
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
  IF entry.reversal_of IS NOT NULL OR (acc.control_kind = 'AP' AND entry.voucher_type = 'AP_INVOICE')
     OR (acc.control_kind = 'GRIR' AND entry.voucher_type IN ('GOODS_RECEIPT', 'AP_INVOICE')) THEN
    RETURN NEW;
  END IF;
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = acc.company_id;
  IF acc.control_kind = 'AP' AND entry.voucher_type = 'FX_REVALUATION' AND entry.reference LIKE 'FXR-%'
     AND acc.currency IS NOT NULL AND trim(acc.currency) <> base_currency AND trim(NEW.currency) = base_currency THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'account is a % control account and is posted only from its sub-ledger', acc.control_kind USING ERRCODE = 'check_violation';
END;
$$;
