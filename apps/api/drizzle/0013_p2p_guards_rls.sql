-- Plan T-17a (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-40 to D-55): row-level security, grants and integrity rules
-- for procure-to-pay. Same model as 0003, 0009 and 0011. Not applied to any hosted database.
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE procurement_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE purchase_order_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE goods_receipts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE goods_receipt_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE supplier_invoices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE supplier_invoice_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ap_open_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE posting_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only. Headers also carry the tenant. Draft lines may be deleted (the guards below
-- refuse it once the document left DRAFT); nothing else is ever deleted by request handlers.
CREATE POLICY suppliers_read ON suppliers FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY suppliers_insert ON suppliers FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY suppliers_update ON suppliers FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY procurement_settings_read ON procurement_settings FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_orders_read ON purchase_orders FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_orders_insert ON purchase_orders FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY purchase_orders_update ON purchase_orders FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_order_lines_read ON purchase_order_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_order_lines_insert ON purchase_order_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_order_lines_update ON purchase_order_lines FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_order_lines_delete ON purchase_order_lines FOR DELETE TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY goods_receipts_read ON goods_receipts FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY goods_receipts_insert ON goods_receipts FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY goods_receipts_update ON goods_receipts FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY goods_receipt_lines_read ON goods_receipt_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY goods_receipt_lines_insert ON goods_receipt_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY goods_receipt_lines_update ON goods_receipt_lines FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY goods_receipt_lines_delete ON goods_receipt_lines FOR DELETE TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_invoices_read ON supplier_invoices FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_invoices_insert ON supplier_invoices FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY supplier_invoices_update ON supplier_invoices FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_invoice_lines_read ON supplier_invoice_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_invoice_lines_insert ON supplier_invoice_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_invoice_lines_update ON supplier_invoice_lines FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_invoice_lines_delete ON supplier_invoice_lines FOR DELETE TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY ap_open_items_read ON ap_open_items FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY ap_open_items_insert ON ap_open_items FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND status = 'OPEN');
--> statement-breakpoint
CREATE POLICY ap_open_items_update ON ap_open_items FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY posting_events_read ON posting_events FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY posting_events_insert ON posting_events FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint

-- 2. Grants: only the columns each action needs. Settings are maintained by migrations and the seed only in T-17a.
GRANT SELECT ON suppliers, procurement_settings, purchase_orders, purchase_order_lines, goods_receipts, goods_receipt_lines, supplier_invoices, supplier_invoice_lines, ap_open_items, posting_events TO afe_app;
--> statement-breakpoint
GRANT INSERT ON suppliers, purchase_orders, purchase_order_lines, goods_receipts, goods_receipt_lines, supplier_invoices, supplier_invoice_lines, ap_open_items, posting_events TO afe_app;
--> statement-breakpoint
GRANT DELETE ON purchase_order_lines, goods_receipt_lines, supplier_invoice_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, name_ar, vat_number, cr_number, payment_terms_days, status) ON suppliers TO afe_app;
--> statement-breakpoint
GRANT UPDATE (supplier_id, order_date, status, net_total, vat_total, gross_total, notes, approval_request_id, approved_by, approved_by_label, issued_at) ON purchase_orders TO afe_app;
--> statement-breakpoint
GRANT UPDATE (received_qty, received_value, invoiced_qty, cleared_value) ON purchase_order_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (receipt_date, delivery_note, status, journal_id, reversal_journal_id, posted_by, posted_by_label, posted_at) ON goods_receipts TO afe_app;
--> statement-breakpoint
GRANT UPDATE (value) ON goods_receipt_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (supplier_invoice_no, invoice_date, posting_date, due_date, stated_net, stated_vat, stated_gross, status, match_outcome, match_result, override_request_id, on_hold, journal_id, reversal_journal_id, posted_by, posted_by_label, posted_at) ON supplier_invoices TO afe_app;
--> statement-breakpoint
GRANT UPDATE (clearing) ON supplier_invoice_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status) ON ap_open_items TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON suppliers, procurement_settings, purchase_orders, purchase_order_lines, goods_receipts, goods_receipt_lines, supplier_invoices, supplier_invoice_lines, ap_open_items, posting_events FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. Posted documents are immutable (only the reversal fields and the invoice hold flag change), and a document's lines change
-- only while it is a draft. These hold for every role, so they hold even if the API is bypassed.
CREATE FUNCTION p2p_po_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('CLOSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'purchase order % is %; it cannot change', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'the company, number and creator of purchase order % cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.supplier_id <> OLD.supplier_id OR NEW.currency <> OLD.currency OR NEW.order_date <> OLD.order_date
     OR NEW.net_total <> OLD.net_total OR NEW.vat_total <> OLD.vat_total OR NEW.gross_total <> OLD.gross_total) THEN
    RAISE EXCEPTION 'purchase order % is no longer a draft; its supplier, date and amounts cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_orders_guard BEFORE UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION p2p_po_guard();
--> statement-breakpoint
CREATE FUNCTION p2p_po_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  po record;
BEGIN
  SELECT status, company_id INTO po FROM purchase_orders WHERE id = coalesce(NEW.po_id, OLD.po_id);
  IF TG_OP = 'UPDATE' AND (NEW.po_id <> OLD.po_id OR NEW.company_id <> OLD.company_id) THEN
    RAISE EXCEPTION 'a purchase order line cannot move to another order' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.company_id IS DISTINCT FROM po.company_id THEN
    RAISE EXCEPTION 'a purchase order line must belong to its order''s company' USING ERRCODE = 'check_violation';
  END IF;
  IF po.status <> 'DRAFT' THEN
    IF TG_OP <> 'UPDATE' OR NEW.line_no <> OLD.line_no OR NEW.description <> OLD.description OR NEW.quantity <> OLD.quantity OR NEW.unit_price <> OLD.unit_price
       OR NEW.net_amount <> OLD.net_amount OR NEW.vat_amount <> OLD.vat_amount OR NEW.vat_rate <> OLD.vat_rate OR NEW.tax_code_id <> OLD.tax_code_id
       OR NEW.account_id <> OLD.account_id OR NEW.cost_center_id IS DISTINCT FROM OLD.cost_center_id OR NEW.profit_center_id IS DISTINCT FROM OLD.profit_center_id THEN
      RAISE EXCEPTION 'the lines of a purchase order that is no longer a draft cannot change' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_lines FOR EACH ROW EXECUTE FUNCTION p2p_po_line_guard();
--> statement-breakpoint
-- Receipts and invoices: a draft changes freely (in its company); POSTED only becomes REVERSED (with its reversal journal), and an
-- invoice may also be put on hold and released; REVERSED and CANCELLED never change.
CREATE FUNCTION p2p_document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb := to_jsonb(OLD);
  n jsonb := to_jsonb(NEW);
  changed text;
BEGIN
  IF n->>'company_id' <> o->>'company_id' OR n->>'tenant_id' <> o->>'tenant_id' OR n->>'number' <> o->>'number' OR n->>'created_by' <> o->>'created_by' THEN
    RAISE EXCEPTION '% %: the company, number and creator cannot change', TG_TABLE_NAME, o->>'number' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION '% % is %; it cannot change', TG_TABLE_NAME, o->>'number', lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'POSTED' THEN
    IF NEW.status NOT IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION '% % is posted; reverse it instead', TG_TABLE_NAME, o->>'number' USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(n) WHERE key NOT IN ('status', 'reversal_journal_id', 'on_hold') AND value IS DISTINCT FROM o->key;
    IF changed IS NOT NULL THEN
      RAISE EXCEPTION '% % is posted; % cannot change', TG_TABLE_NAME, o->>'number', changed USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status = 'REVERSED' AND n->>'reversal_journal_id' IS NULL THEN
      RAISE EXCEPTION '% % can only be reversed by a reversal journal', TG_TABLE_NAME, o->>'number' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status = 'POSTED' AND n->>'journal_id' IS NULL THEN
    RAISE EXCEPTION '% % cannot be posted without its journal', TG_TABLE_NAME, o->>'number' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipts_guard BEFORE UPDATE ON goods_receipts FOR EACH ROW EXECUTE FUNCTION p2p_document_guard();
--> statement-breakpoint
CREATE TRIGGER supplier_invoices_guard BEFORE UPDATE ON supplier_invoices FOR EACH ROW EXECUTE FUNCTION p2p_document_guard();
--> statement-breakpoint
-- Lines: in the document's company; changed only while it is a draft, except the value and clearing figures set in the posting
-- transaction itself (the header is still DRAFT then: the lines are valued first, the header is posted last).
CREATE FUNCTION p2p_document_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
--> statement-breakpoint
CREATE TRIGGER goods_receipt_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON goods_receipt_lines FOR EACH ROW EXECUTE FUNCTION p2p_document_line_guard();
--> statement-breakpoint
CREATE TRIGGER supplier_invoice_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON supplier_invoice_lines FOR EACH ROW EXECUTE FUNCTION p2p_document_line_guard();
--> statement-breakpoint
-- Open items: only OPEN changes (to CLOSED by a payment in Wave 4, or REVERSED with its invoice); amounts never change.
CREATE FUNCTION p2p_open_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'OPEN' OR to_jsonb(NEW) - 'status' IS DISTINCT FROM to_jsonb(OLD) - 'status' THEN
    RAISE EXCEPTION 'an AP open item changes only from OPEN to CLOSED or REVERSED' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ap_open_items_guard BEFORE UPDATE ON ap_open_items FOR EACH ROW EXECUTE FUNCTION p2p_open_item_guard();
--> statement-breakpoint
-- Posting events are append-only for every role (plan T-26).
CREATE FUNCTION p2p_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER posting_events_append_only BEFORE UPDATE OR DELETE ON posting_events FOR EACH ROW EXECUTE FUNCTION p2p_append_only();
--> statement-breakpoint

-- 4. Control accounts (default D-50): request handlers never mark or unmark one, and a journal line on one is accepted only in a
-- voucher of its sub-ledger (AP: supplier invoices; GR/IR: goods receipts and supplier invoices) or in a reversal.
CREATE FUNCTION p2p_control_kind_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
--> statement-breakpoint
CREATE TRIGGER gl_accounts_control_kind_guard BEFORE INSERT OR UPDATE ON gl_accounts FOR EACH ROW EXECUTE FUNCTION p2p_control_kind_guard();
--> statement-breakpoint
CREATE FUNCTION p2p_control_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
--> statement-breakpoint
CREATE TRIGGER journal_lines_control_guard BEFORE INSERT ON journal_lines FOR EACH ROW EXECUTE FUNCTION p2p_control_line_guard();
