-- Plan T-17e (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-68 to D-75): grants and integrity rules for service lines,
-- receipt inspection and closing purchase orders. No new table. Not applied to any hosted database.

-- 1. Grants: closing an order, and inspecting a receipt line (its accepted and rejected split and the inspection columns).
GRANT UPDATE (closed_by, closed_by_label, closed_at, close_reason) ON purchase_orders TO afe_app;
--> statement-breakpoint
GRANT UPDATE (quantity_accepted, quantity_rejected, inspection, inspection_note, inspected_by, inspected_by_label, inspected_at) ON goods_receipt_lines TO afe_app;
--> statement-breakpoint

-- 2. Receipt lines get their own guard (replacing p2p_document_line_guard for this table only): a draft's lines are on the
-- receipt's order and company; a service line has no rejected quantity; a line needs inspection exactly when its PO line does;
-- the only edit besides the posting value is one inspection, by someone other than the receipt's creator, that keeps the
-- delivered quantity (accepted + rejected).
CREATE FUNCTION p2p_receipt_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
--> statement-breakpoint
DROP TRIGGER goods_receipt_lines_guard ON goods_receipt_lines;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON goods_receipt_lines FOR EACH ROW EXECUTE FUNCTION p2p_receipt_line_guard();
--> statement-breakpoint

-- 3. A receipt posts only once every line that needs inspection has been inspected.
CREATE FUNCTION p2p_receipt_inspection_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'POSTED' AND OLD.status = 'DRAFT' AND EXISTS (SELECT 1 FROM goods_receipt_lines WHERE receipt_id = NEW.id AND inspection = 'PENDING') THEN
    RAISE EXCEPTION 'goods receipt % has lines pending inspection', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipts_inspection_guard BEFORE UPDATE ON goods_receipts FOR EACH ROW EXECUTE FUNCTION p2p_receipt_inspection_guard();
--> statement-breakpoint

-- 4. Closing: only an issued order, with who, when and why, once every line's GR/IR is cleared (received = invoiced, in quantity
-- and value) and no draft document is open against it. The close columns are set only by closing. 0013 keeps a closed order
-- unchanged for good.
CREATE FUNCTION p2p_po_close_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'CLOSED' THEN
    IF OLD.status <> 'ISSUED' THEN
      RAISE EXCEPTION 'purchase order % is %; only an issued order can be closed', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.closed_by IS NULL OR NEW.closed_at IS NULL OR coalesce(btrim(NEW.close_reason), '') = '' THEN
      RAISE EXCEPTION 'closing purchase order % needs who closed it, when and why', OLD.number USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM purchase_order_lines WHERE po_id = NEW.id AND (received_qty <> invoiced_qty OR received_value <> cleared_value)) THEN
      RAISE EXCEPTION 'purchase order % has goods received but not invoiced (GR/IR is not cleared)', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM goods_receipts WHERE po_id = NEW.id AND status = 'DRAFT') OR EXISTS (SELECT 1 FROM supplier_invoices WHERE po_id = NEW.id AND status = 'DRAFT')
       OR EXISTS (SELECT 1 FROM purchase_returns WHERE po_id = NEW.id AND status = 'DRAFT') OR EXISTS (SELECT 1 FROM supplier_credit_notes WHERE po_id = NEW.id AND status = 'DRAFT') THEN
      RAISE EXCEPTION 'purchase order % has draft documents; post or cancel them first', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW.closed_by IS NOT NULL OR NEW.closed_at IS NOT NULL OR NEW.close_reason IS NOT NULL THEN
    RAISE EXCEPTION 'the close columns of purchase order % are set only by closing it', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_orders_close_guard BEFORE UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION p2p_po_close_guard();
--> statement-breakpoint

-- 5. Order lines: the line type and the inspection flag are fixed once the order leaves DRAFT, and nothing on the lines of a
-- closed order changes (no posting or reversal reaches it).
CREATE FUNCTION p2p_po_line_kind_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  po_status purchase_order_status;
BEGIN
  SELECT status INTO po_status FROM purchase_orders WHERE id = OLD.po_id;
  IF po_status = 'CLOSED' THEN
    RAISE EXCEPTION 'the lines of a closed purchase order cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF po_status <> 'DRAFT' AND (NEW.line_type <> OLD.line_type OR NEW.inspection_required <> OLD.inspection_required) THEN
    RAISE EXCEPTION 'the line type and inspection flag of an order that is no longer a draft cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_kind_guard BEFORE UPDATE ON purchase_order_lines FOR EACH ROW EXECUTE FUNCTION p2p_po_line_kind_guard();
--> statement-breakpoint

-- 6. No new receipt, invoice, return or note against a closed order.
CREATE FUNCTION p2p_closed_po_document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM purchase_orders WHERE id = (to_jsonb(NEW)->>'po_id')::uuid AND status = 'CLOSED') THEN
    RAISE EXCEPTION 'the purchase order of this % is closed', replace(TG_TABLE_NAME, '_', ' ') USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipts_closed_po_guard BEFORE INSERT ON goods_receipts FOR EACH ROW EXECUTE FUNCTION p2p_closed_po_document_guard();
--> statement-breakpoint
CREATE TRIGGER supplier_invoices_closed_po_guard BEFORE INSERT ON supplier_invoices FOR EACH ROW EXECUTE FUNCTION p2p_closed_po_document_guard();
--> statement-breakpoint
CREATE TRIGGER purchase_returns_closed_po_guard BEFORE INSERT ON purchase_returns FOR EACH ROW EXECUTE FUNCTION p2p_closed_po_document_guard();
--> statement-breakpoint
CREATE TRIGGER supplier_credit_notes_closed_po_guard BEFORE INSERT ON supplier_credit_notes FOR EACH ROW EXECUTE FUNCTION p2p_closed_po_document_guard();
