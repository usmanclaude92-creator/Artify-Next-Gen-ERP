-- Plan T-18a (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-89 to D-99): row-level security, grants and integrity rules
-- for order-to-cash. Same model as 0003, 0013 and 0021. Not applied to any hosted database.
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sales_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sales_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sales_order_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE delivery_notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE delivery_note_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE customer_invoices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE customer_invoice_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ar_open_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only. Headers also carry the tenant. Draft lines may be deleted (the guards below refuse
-- it once the document left DRAFT); nothing else is ever deleted by request handlers.
CREATE POLICY customers_read ON customers FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customers_insert ON customers FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY customers_update ON customers FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_settings_read ON sales_settings FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_orders_read ON sales_orders FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_orders_insert ON sales_orders FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY sales_orders_update ON sales_orders FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_order_lines_read ON sales_order_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_order_lines_insert ON sales_order_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_order_lines_update ON sales_order_lines FOR UPDATE TO afe_app USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_order_lines_delete ON sales_order_lines FOR DELETE TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY delivery_notes_read ON delivery_notes FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY delivery_notes_insert ON delivery_notes FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY delivery_notes_update ON delivery_notes FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY delivery_note_lines_read ON delivery_note_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY delivery_note_lines_insert ON delivery_note_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY delivery_note_lines_delete ON delivery_note_lines FOR DELETE TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_invoices_read ON customer_invoices FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_invoices_insert ON customer_invoices FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY customer_invoices_update ON customer_invoices FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_invoice_lines_read ON customer_invoice_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_invoice_lines_insert ON customer_invoice_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_invoice_lines_delete ON customer_invoice_lines FOR DELETE TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY ar_open_items_read ON ar_open_items FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY ar_open_items_insert ON ar_open_items FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND status = 'OPEN');
--> statement-breakpoint
CREATE POLICY ar_open_items_update ON ar_open_items FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants: only the columns each action needs. Settings are maintained by migrations and the seed only in T-18a.
GRANT SELECT ON customers, sales_settings, sales_orders, sales_order_lines, delivery_notes, delivery_note_lines, customer_invoices, customer_invoice_lines, ar_open_items TO afe_app;
--> statement-breakpoint
GRANT INSERT ON customers, sales_orders, sales_order_lines, delivery_notes, delivery_note_lines, customer_invoices, customer_invoice_lines, ar_open_items TO afe_app;
--> statement-breakpoint
GRANT DELETE ON sales_order_lines, delivery_note_lines, customer_invoice_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, name_ar, vat_number, cr_number, payment_terms_days, status, credit_limit, credit_hold, credit_hold_reason, credit_changed_by, credit_changed_at) ON customers TO afe_app;
--> statement-breakpoint
GRANT UPDATE (customer_id, order_date, customer_reference, status, net_total, vat_total, gross_total, notes, credit_exposure, credit_limit_checked, credit_checked_at, credit_request_id, released_by, released_by_label, released_at, closed_by, closed_by_label, closed_at, close_reason) ON sales_orders TO afe_app;
--> statement-breakpoint
GRANT UPDATE (delivered_qty, invoiced_qty) ON sales_order_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (delivery_date, ship_to, status, posted_by, posted_by_label, posted_at, reversed_by, reversed_at) ON delivery_notes TO afe_app;
--> statement-breakpoint
GRANT UPDATE (number, invoice_date, due_date, net_total, vat_total, gross_total, notes, status, journal_id, reversal_journal_id, posted_by, posted_by_label, posted_at) ON customer_invoices TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status) ON ar_open_items TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON customers, sales_settings, sales_orders, sales_order_lines, delivery_notes, delivery_note_lines, customer_invoices, customer_invoice_lines, ar_open_items FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. Customers (D-90): a change of the credit limit or hold names who made it, as the session's user, at that moment. Who may make
-- it (credit.manage) is decided by the API from the database; the audit log keeps before and after.
CREATE FUNCTION o2c_customer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.code <> OLD.code OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.currency <> OLD.currency THEN
    RAISE EXCEPTION 'customer %: the company, code, currency and creator cannot change', OLD.code USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.credit_limit <> OLD.credit_limit OR NEW.credit_hold <> OLD.credit_hold) AND current_user = 'afe_app'
     AND (NEW.credit_changed_by IS DISTINCT FROM afe_user_id() OR NEW.credit_changed_at IS NOT DISTINCT FROM OLD.credit_changed_at) THEN
    RAISE EXCEPTION 'customer %: a credit change must record who made it and when', OLD.code USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER customers_guard BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION o2c_customer_guard();
--> statement-breakpoint

-- 4. Sales orders: the status moves only along the lifecycle, a closed or cancelled order never changes, and once the order left
-- DRAFT its customer, date and amounts are fixed. An order on credit hold reaches RELEASED only with an approved release request
-- for exactly its gross, decided by someone other than its creator (D-91). This holds for every role, even if the API is bypassed.
CREATE FUNCTION o2c_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  req record;
BEGIN
  IF OLD.status IN ('CLOSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'sales order % is %; it cannot change', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'the company, number and creator of sales order % cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.customer_id <> OLD.customer_id OR NEW.currency <> OLD.currency OR NEW.order_date <> OLD.order_date
     OR NEW.net_total <> OLD.net_total OR NEW.vat_total <> OLD.vat_total OR NEW.gross_total <> OLD.gross_total) THEN
    RAISE EXCEPTION 'sales order % is no longer a draft; its customer, date and amounts cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'DRAFT' AND NEW.status IN ('APPROVED', 'ON_CREDIT_HOLD', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('RELEASED', 'ON_CREDIT_HOLD', 'CANCELLED'))
    OR (OLD.status = 'ON_CREDIT_HOLD' AND NEW.status IN ('RELEASED', 'DRAFT', 'CANCELLED'))
    OR (OLD.status = 'RELEASED' AND NEW.status IN ('CLOSED', 'CANCELLED'))) THEN
    RAISE EXCEPTION 'sales order % cannot move from % to %', OLD.number, OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'ON_CREDIT_HOLD' AND NEW.status = 'RELEASED' THEN
    SELECT document_type, document_id, status, amount, decided_by INTO req FROM approval_requests WHERE id = NEW.credit_request_id;
    IF req.status IS DISTINCT FROM 'APPROVED' OR req.document_type <> 'sales_order_credit_release' OR req.document_id <> NEW.id::text
       OR req.amount <> NEW.gross_total OR req.decided_by IS NULL OR req.decided_by = NEW.created_by THEN
      RAISE EXCEPTION 'sales order % is on credit hold; it is released only by an approved credit release for %', OLD.number, NEW.gross_total USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_orders_guard BEFORE UPDATE ON sales_orders FOR EACH ROW EXECUTE FUNCTION o2c_order_guard();
--> statement-breakpoint
-- Order lines: in their order's company; added, replaced or deleted only while the order is a draft; afterwards only the delivered
-- and invoiced counters change, and only while the order is released (deliveries and invoices are made only against a released
-- order). The CHECK constraints on the table refuse over-delivery and over-invoicing (D-89, D-93).
CREATE FUNCTION o2c_order_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  so record;
BEGIN
  SELECT status, company_id INTO so FROM sales_orders WHERE id = coalesce(NEW.order_id, OLD.order_id);
  IF TG_OP = 'UPDATE' AND (NEW.order_id <> OLD.order_id OR NEW.company_id <> OLD.company_id) THEN
    RAISE EXCEPTION 'a sales order line cannot move to another order' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.company_id IS DISTINCT FROM so.company_id THEN
    RAISE EXCEPTION 'a sales order line must belong to its order''s company' USING ERRCODE = 'check_violation';
  END IF;
  IF so.status <> 'DRAFT' THEN
    IF TG_OP <> 'UPDATE' OR (to_jsonb(NEW) - 'delivered_qty' - 'invoiced_qty') IS DISTINCT FROM (to_jsonb(OLD) - 'delivered_qty' - 'invoiced_qty') THEN
      RAISE EXCEPTION 'the lines of a sales order that is no longer a draft cannot change' USING ERRCODE = 'restrict_violation';
    END IF;
    IF so.status <> 'RELEASED' AND (NEW.delivered_qty <> OLD.delivered_qty OR NEW.invoiced_qty <> OLD.invoiced_qty) THEN
      RAISE EXCEPTION 'deliveries and invoices are recorded only against a released sales order' USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF TG_OP = 'UPDATE' AND (NEW.delivered_qty <> OLD.delivered_qty OR NEW.invoiced_qty <> OLD.invoiced_qty) THEN
    RAISE EXCEPTION 'deliveries and invoices are recorded only against a released sales order' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_order_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON sales_order_lines FOR EACH ROW EXECUTE FUNCTION o2c_order_line_guard();
--> statement-breakpoint

-- 5. Delivery notes (D-93): a draft changes freely in its company; POSTED only becomes REVERSED (with who and when); REVERSED and
-- CANCELLED never change. Nothing is posted to the ledger.
CREATE FUNCTION o2c_delivery_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed text;
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.created_by <> OLD.created_by OR NEW.order_id <> OLD.order_id THEN
    RAISE EXCEPTION 'delivery note %: the company, number, order and creator cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'delivery note % is %; it cannot change', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'POSTED' THEN
    IF NEW.status NOT IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'delivery note % is posted; reverse it instead', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW)) WHERE key NOT IN ('status', 'reversed_by', 'reversed_at') AND value IS DISTINCT FROM to_jsonb(OLD)->key;
    IF changed IS NOT NULL THEN
      RAISE EXCEPTION 'delivery note % is posted; % cannot change', OLD.number, changed USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status = 'REVERSED' AND (NEW.reversed_by IS NULL OR NEW.reversed_at IS NULL) THEN
      RAISE EXCEPTION 'delivery note % is reversed with who and when', OLD.number USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status = 'POSTED' AND (NEW.posted_by IS NULL OR NEW.posted_at IS NULL) THEN
    RAISE EXCEPTION 'delivery note % is posted with who and when', OLD.number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER delivery_notes_guard BEFORE UPDATE ON delivery_notes FOR EACH ROW EXECUTE FUNCTION o2c_delivery_guard();
--> statement-breakpoint

-- 6. Customer invoices: a draft has no number; the number is set once, when it posts with its journal (D-98). POSTED only becomes
-- REVERSED with its reversal journal; REVERSED and CANCELLED never change.
CREATE FUNCTION o2c_invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed text;
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by OR NEW.order_id <> OLD.order_id OR NEW.customer_id <> OLD.customer_id THEN
    RAISE EXCEPTION 'customer invoice %: the company, customer, order and creator cannot change', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NOT NULL AND NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'customer invoice %: its number cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NULL AND NEW.number IS NOT NULL AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'POSTED') THEN
    RAISE EXCEPTION 'a customer invoice number is allocated only when the invoice posts' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'customer invoice % is %; it cannot change', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'POSTED' THEN
    IF NEW.status NOT IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'customer invoice % is posted; reverse it instead', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW)) WHERE key NOT IN ('status', 'reversal_journal_id') AND value IS DISTINCT FROM to_jsonb(OLD)->key;
    IF changed IS NOT NULL THEN
      RAISE EXCEPTION 'customer invoice % is posted; % cannot change', OLD.number, changed USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status = 'REVERSED' AND NEW.reversal_journal_id IS NULL THEN
      RAISE EXCEPTION 'customer invoice % can only be reversed by a reversal journal', OLD.number USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status = 'POSTED' AND (NEW.journal_id IS NULL OR NEW.number IS NULL) THEN
    RAISE EXCEPTION 'a customer invoice cannot be posted without its number and journal' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER customer_invoices_guard BEFORE UPDATE ON customer_invoices FOR EACH ROW EXECUTE FUNCTION o2c_invoice_guard();
--> statement-breakpoint
-- Delivery and invoice lines: in the document's company and on the document's order; added or deleted only while the document is a
-- draft; never edited (replaced).
CREATE FUNCTION o2c_document_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  head record;
  line_order uuid;
BEGIN
  IF TG_TABLE_NAME = 'delivery_note_lines' THEN
    SELECT status, company_id, order_id INTO head FROM delivery_notes WHERE id = coalesce(NEW.delivery_id, OLD.delivery_id);
  ELSE
    SELECT status, company_id, order_id INTO head FROM customer_invoices WHERE id = coalesce(NEW.invoice_id, OLD.invoice_id);
  END IF;
  IF head.status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'the lines of a % that is no longer a draft cannot change', replace(TG_TABLE_NAME, '_lines', '') USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'document lines are replaced, not edited' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id IS DISTINCT FROM head.company_id THEN
    RAISE EXCEPTION 'a document line must belong to its document''s company' USING ERRCODE = 'check_violation';
  END IF;
  SELECT order_id INTO line_order FROM sales_order_lines WHERE id = NEW.order_line_id;
  IF line_order IS DISTINCT FROM head.order_id THEN
    RAISE EXCEPTION 'a document line must be on its document''s sales order' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER delivery_note_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON delivery_note_lines FOR EACH ROW EXECUTE FUNCTION o2c_document_line_guard();
--> statement-breakpoint
CREATE TRIGGER customer_invoice_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_invoice_lines FOR EACH ROW EXECUTE FUNCTION o2c_document_line_guard();
--> statement-breakpoint

-- 7. AR open items: opened for a posted invoice with its customer, currency and gross; afterwards only OPEN changes (to CLOSED by
-- a receipt in T-18c, or REVERSED with its invoice); amounts never change.
CREATE FUNCTION o2c_open_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
--> statement-breakpoint
CREATE TRIGGER ar_open_items_guard BEFORE INSERT OR UPDATE ON ar_open_items FOR EACH ROW EXECUTE FUNCTION o2c_open_item_guard();
--> statement-breakpoint

-- 8. AR control (D-95): a journal line on an account marked AR is accepted only in a customer invoice voucher (AR_INVOICE, posted
-- by the AR sub-ledger; no longer a manual voucher type) or in a reversal. The AP, GR/IR and revaluation rules of 0021 are kept.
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
