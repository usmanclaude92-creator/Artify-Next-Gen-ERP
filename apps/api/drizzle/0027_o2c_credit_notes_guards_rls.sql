-- Plan T-18d (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-106 to D-110): row-level security, grants and integrity rules for
-- customer credit notes and their application to open invoices. Same model as 0023 and 0025. Not applied to any hosted database.
ALTER TABLE customer_credit_notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE customer_credit_note_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only. Draft lines are replaced (deleted and inserted); nothing else is deleted.
CREATE POLICY customer_credit_notes_read ON customer_credit_notes FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_credit_notes_insert ON customer_credit_notes FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY customer_credit_notes_update ON customer_credit_notes FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_credit_note_lines_read ON customer_credit_note_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_credit_note_lines_insert ON customer_credit_note_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_credit_note_lines_delete ON customer_credit_note_lines FOR DELETE TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants.
GRANT SELECT, INSERT ON customer_credit_notes, customer_credit_note_lines TO afe_app;
--> statement-breakpoint
GRANT DELETE ON customer_credit_note_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (credit_date, reason, net_total, vat_total, gross_total, status, number, journal_id, reversal_journal_id, allocated_amount, posted_by, posted_by_label, posted_at) ON customer_credit_notes TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON customer_credit_notes, customer_credit_note_lines FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. Credit notes (D-106, D-107): against a posted invoice of the same company and customer; numbered once, when posted; when it
-- posts, no invoice line is credited above its invoiced quantity in total; a posted note changes only by application or reversal,
-- and its allocated amount always equals its applications in force.
CREATE FUNCTION o2c_credit_note_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv record;
  changed text;
  allocated numeric;
  over text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a customer credit note is never deleted; cancel a draft or reverse a posted one' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT status, company_id, customer_id INTO inv FROM customer_invoices WHERE id = NEW.invoice_id;
  IF TG_OP = 'INSERT' THEN
    IF inv.status IS DISTINCT FROM 'POSTED' OR inv.company_id <> NEW.company_id OR inv.customer_id <> NEW.customer_id OR NEW.number IS NOT NULL OR NEW.allocated_amount <> 0 THEN
      RAISE EXCEPTION 'a credit note is a draft against a posted invoice of the same company and customer' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by OR NEW.customer_id <> OLD.customer_id OR NEW.invoice_id <> OLD.invoice_id THEN
    RAISE EXCEPTION 'customer credit note %: the company, invoice, customer and creator cannot change', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NOT NULL AND NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'customer credit note %: its number cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NULL AND NEW.number IS NOT NULL AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'POSTED') THEN
    RAISE EXCEPTION 'a credit note number is allocated only when the credit note posts' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'customer credit note % is %; it cannot change', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'POSTED' THEN
    IF NEW.status NOT IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'customer credit note % is posted; reverse it instead', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW)) WHERE key NOT IN ('status', 'reversal_journal_id', 'allocated_amount') AND value IS DISTINCT FROM to_jsonb(OLD)->key;
    IF changed IS NOT NULL THEN
      RAISE EXCEPTION 'customer credit note % is posted; % cannot change', OLD.number, changed USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status = 'REVERSED' AND (NEW.reversal_journal_id IS NULL OR NEW.allocated_amount <> 0) THEN
      RAISE EXCEPTION 'customer credit note % is reversed by a reversal journal, after its applications are released', OLD.number USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.allocated_amount <> 0 THEN
    RAISE EXCEPTION 'only a posted credit note can be applied' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'DRAFT' AND NEW.status = 'POSTED' THEN
    IF NEW.journal_id IS NULL OR NEW.number IS NULL OR inv.status IS DISTINCT FROM 'POSTED' THEN
      RAISE EXCEPTION 'a credit note posts with its number and journal, against a posted invoice' USING ERRCODE = 'check_violation';
    END IF;
    SELECT string_agg(il.line_no::text, ', ') INTO over
    FROM customer_invoice_lines il
    WHERE il.invoice_id = NEW.invoice_id
      AND il.quantity < (SELECT coalesce(sum(cl.quantity), 0) FROM customer_credit_note_lines cl JOIN customer_credit_notes cn ON cn.id = cl.credit_note_id
                         WHERE cl.invoice_line_id = il.id AND (cn.status = 'POSTED' OR cn.id = NEW.id));
    IF over IS NOT NULL THEN
      RAISE EXCEPTION 'invoice line(s) % would be credited above their invoiced quantity', over USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  SELECT coalesce(sum(amount), 0) INTO allocated FROM receipt_allocations WHERE credit_note_id = NEW.id AND released_at IS NULL;
  IF NEW.allocated_amount <> allocated THEN
    RAISE EXCEPTION 'customer credit note %: the allocated amount must equal its applications in force', coalesce(NEW.number, 'draft') USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER customer_credit_notes_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_credit_notes FOR EACH ROW EXECUTE FUNCTION o2c_credit_note_guard();
--> statement-breakpoint

-- 4. Credit note lines: only while the note is a draft, on a line of the note's invoice, in its company; goods returned only on a
-- goods line (D-108).
CREATE FUNCTION o2c_credit_note_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  head record;
  il record;
BEGIN
  SELECT status, company_id, invoice_id INTO head FROM customer_credit_notes WHERE id = coalesce(NEW.credit_note_id, OLD.credit_note_id);
  IF head.status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'the lines of a credit note that is no longer a draft cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'document lines are replaced, not edited' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT l.invoice_id, ol.line_type::text AS line_type INTO il FROM customer_invoice_lines l JOIN sales_order_lines ol ON ol.id = l.order_line_id WHERE l.id = NEW.invoice_line_id;
  IF NEW.company_id IS DISTINCT FROM head.company_id OR il.invoice_id IS DISTINCT FROM head.invoice_id THEN
    RAISE EXCEPTION 'a credit note line must be on a line of the credit note''s invoice, in its company' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.goods_returned AND il.line_type <> 'GOODS' THEN
    RAISE EXCEPTION 'only goods can be returned' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER customer_credit_note_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_credit_note_lines FOR EACH ROW EXECUTE FUNCTION o2c_credit_note_line_guard();
--> statement-breakpoint

-- 5. Allocations (replaces the 0025 rule): from a posted receipt or a posted credit note, to an open item of the same customer and
-- company; afterwards only released, never edited or deleted.
CREATE OR REPLACE FUNCTION o2c_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  src record;
  item record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an allocation is never deleted; reverse its receipt or credit note to release it' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.receipt_id IS NOT NULL THEN
      SELECT status::text AS status, company_id, customer_id INTO src FROM customer_receipts WHERE id = NEW.receipt_id;
    ELSE
      SELECT status::text AS status, company_id, customer_id INTO src FROM customer_credit_notes WHERE id = NEW.credit_note_id;
    END IF;
    SELECT status, company_id, customer_id INTO item FROM ar_open_items WHERE id = NEW.open_item_id;
    IF src.status IS DISTINCT FROM 'POSTED' OR item.status IS DISTINCT FROM 'OPEN' OR src.company_id <> NEW.company_id OR item.company_id <> NEW.company_id OR src.customer_id <> item.customer_id THEN
      RAISE EXCEPTION 'a receipt or credit note is allocated only when posted, to an open item of the same customer and company' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR to_jsonb(NEW) - 'released_at' IS DISTINCT FROM to_jsonb(OLD) - 'released_at' THEN
    RAISE EXCEPTION 'an allocation is only released, once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
