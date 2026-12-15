-- Plan T-17d (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-60 to D-67): row-level security, grants and integrity rules
-- for purchase returns and supplier credit and debit notes. Same model as 0013. Not applied to any hosted database.
ALTER TABLE purchase_returns ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE purchase_return_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE supplier_credit_notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE supplier_credit_note_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only; a document is created as a DRAFT by the signed-in user.
CREATE POLICY purchase_returns_read ON purchase_returns FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_returns_insert ON purchase_returns FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY purchase_returns_update ON purchase_returns FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_return_lines_read ON purchase_return_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_return_lines_insert ON purchase_return_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_return_lines_update ON purchase_return_lines FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_credit_notes_read ON supplier_credit_notes FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_credit_notes_insert ON supplier_credit_notes FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY supplier_credit_notes_update ON supplier_credit_notes FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_credit_note_lines_read ON supplier_credit_note_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_credit_note_lines_insert ON supplier_credit_note_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_credit_note_lines_update ON supplier_credit_note_lines FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants: lines are written once with their document and never deleted; posting sets only their value or clearing.
GRANT SELECT, INSERT ON purchase_returns, purchase_return_lines, supplier_credit_notes, supplier_credit_note_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, journal_id, reversal_journal_id, posted_by, posted_by_label, posted_at) ON purchase_returns, supplier_credit_notes TO afe_app;
--> statement-breakpoint
GRANT UPDATE (value) ON purchase_return_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (clearing) ON supplier_credit_note_lines TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON purchase_returns, purchase_return_lines, supplier_credit_notes, supplier_credit_note_lines FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. Headers follow the receipt and invoice rules of 0013: POSTED only becomes REVERSED with its reversal journal; REVERSED and
-- CANCELLED never change.
CREATE TRIGGER purchase_returns_guard BEFORE UPDATE ON purchase_returns FOR EACH ROW EXECUTE FUNCTION p2p_document_guard();
--> statement-breakpoint
CREATE TRIGGER supplier_credit_notes_guard BEFORE UPDATE ON supplier_credit_notes FOR EACH ROW EXECUTE FUNCTION p2p_document_guard();
--> statement-breakpoint

-- 4. A document points only at a source of its own company: a return at a posted receipt of its order, a note at a posted
-- invoice of its supplier and order.
CREATE FUNCTION p2p_return_note_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  src record;
BEGIN
  IF TG_TABLE_NAME = 'purchase_returns' THEN
    SELECT company_id, po_id, status, NULL::uuid AS supplier_id INTO src FROM goods_receipts WHERE id = NEW.receipt_id;
  ELSE
    SELECT company_id, po_id, status, supplier_id INTO src FROM supplier_invoices WHERE id = NEW.invoice_id;
  END IF;
  IF src.company_id IS DISTINCT FROM NEW.company_id OR src.po_id IS DISTINCT FROM NEW.po_id
     OR (TG_TABLE_NAME = 'supplier_credit_notes' AND src.supplier_id IS DISTINCT FROM (to_jsonb(NEW)->>'supplier_id')::uuid) THEN
    RAISE EXCEPTION '% must refer to a document of its own company, order and supplier', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF src.status <> 'POSTED' THEN
    RAISE EXCEPTION '% can only be raised against a posted document', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_returns_source_guard BEFORE INSERT ON purchase_returns FOR EACH ROW EXECUTE FUNCTION p2p_return_note_source_guard();
--> statement-breakpoint
CREATE TRIGGER supplier_credit_notes_source_guard BEFORE INSERT ON supplier_credit_notes FOR EACH ROW EXECUTE FUNCTION p2p_return_note_source_guard();
--> statement-breakpoint

-- 5. Lines: in the document's company, on a line of its source document and the same order line; written while the document is
-- a draft; afterwards only the value or clearing set in the posting transaction may change (the header is posted last).
CREATE FUNCTION p2p_return_note_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  head record;
  src_po_line uuid;
  src_head uuid;
BEGIN
  IF TG_TABLE_NAME = 'purchase_return_lines' THEN
    SELECT status, company_id, receipt_id AS source_id INTO head FROM purchase_returns WHERE id = NEW.return_id;
    SELECT po_line_id, receipt_id INTO src_po_line, src_head FROM goods_receipt_lines WHERE id = NEW.receipt_line_id;
  ELSE
    SELECT status, company_id, invoice_id AS source_id INTO head FROM supplier_credit_notes WHERE id = NEW.note_id;
    SELECT po_line_id, invoice_id INTO src_po_line, src_head FROM supplier_invoice_lines WHERE id = NEW.invoice_line_id;
  END IF;
  IF head.status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'the lines of a % that is no longer a draft cannot change', replace(TG_TABLE_NAME, '_lines', '') USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id IS DISTINCT FROM head.company_id THEN
    RAISE EXCEPTION 'a document line must belong to its document''s company' USING ERRCODE = 'check_violation';
  END IF;
  IF src_head IS DISTINCT FROM head.source_id OR src_po_line IS DISTINCT FROM NEW.po_line_id THEN
    RAISE EXCEPTION 'a % must refer to a line of its source document and the same order line', replace(TG_TABLE_NAME, '_lines', ' line') USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'value' - 'clearing' IS DISTINCT FROM to_jsonb(OLD) - 'value' - 'clearing' THEN
    RAISE EXCEPTION 'document lines are written once, not edited' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_return_lines_guard BEFORE INSERT OR UPDATE ON purchase_return_lines FOR EACH ROW EXECUTE FUNCTION p2p_return_note_line_guard();
--> statement-breakpoint
CREATE TRIGGER supplier_credit_note_lines_guard BEFORE INSERT OR UPDATE ON supplier_credit_note_lines FOR EACH ROW EXECUTE FUNCTION p2p_return_note_line_guard();
--> statement-breakpoint

-- 6. AP open items: an invoice opens a positive item, a credit or debit note a negative one, in the document's own company.
CREATE FUNCTION p2p_open_item_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  src_company uuid;
BEGIN
  IF NEW.credit_note_id IS NOT NULL THEN
    SELECT company_id INTO src_company FROM supplier_credit_notes WHERE id = NEW.credit_note_id;
    IF NEW.amount >= 0 OR NEW.base_amount >= 0 THEN
      RAISE EXCEPTION 'the open item of a credit or debit note is negative' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT company_id INTO src_company FROM supplier_invoices WHERE id = NEW.invoice_id;
    IF NEW.amount < 0 OR NEW.base_amount < 0 THEN
      RAISE EXCEPTION 'the open item of an invoice is not negative' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF src_company IS DISTINCT FROM NEW.company_id THEN
    RAISE EXCEPTION 'an AP open item belongs to its document''s company' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ap_open_items_source_guard BEFORE INSERT ON ap_open_items FOR EACH ROW EXECUTE FUNCTION p2p_open_item_source_guard();
