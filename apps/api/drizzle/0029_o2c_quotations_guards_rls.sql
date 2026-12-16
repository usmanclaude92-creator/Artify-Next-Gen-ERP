-- Plan T-18e (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-111 to D-115): row-level security, grants and integrity rules for
-- sales quotations. Same model as 0015 (requisitions) and 0023. Not applied to any hosted database.
ALTER TABLE sales_quotations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sales_quotation_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only; a quotation is created as a DRAFT by the signed-in user.
CREATE POLICY sales_quotations_read ON sales_quotations FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_quotations_insert ON sales_quotations FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY sales_quotations_update ON sales_quotations FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_quotation_lines_read ON sales_quotation_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_quotation_lines_insert ON sales_quotation_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY sales_quotation_lines_delete ON sales_quotation_lines FOR DELETE TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants: lines are replaced (deleted and inserted) while the quotation is a draft, never updated.
GRANT SELECT, INSERT ON sales_quotations, sales_quotation_lines TO afe_app;
--> statement-breakpoint
GRANT DELETE ON sales_quotation_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (customer_id, quote_date, valid_until, customer_reference, status, net_total, vat_total, gross_total, max_discount_percent, notes, approval_request_id, approved_by, approved_by_label, order_id, cancel_reason) ON sales_quotations TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON sales_quotations, sales_quotation_lines FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. A quotation moves only along DRAFT -> SUBMITTED -> APPROVED -> CONVERTED (back to DRAFT on rejection, or CANCELLED);
-- CONVERTED and CANCELLED never change; after DRAFT its customer, dates and amounts are fixed (D-114). It reaches APPROVED only
-- with an approved request for exactly its gross, decided by someone other than its creator (D-112), and CONVERTED only into a
-- sales order of its own company and customer, no later than its last valid day (D-113). This holds even if the API is bypassed.
CREATE FUNCTION o2c_quotation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  req record;
  so record;
BEGIN
  IF OLD.status IN ('CONVERTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'sales quotation % is %; it cannot change', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.created_by <> OLD.created_by OR NEW.currency <> OLD.currency THEN
    RAISE EXCEPTION 'the company, number, currency and creator of sales quotation % cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.customer_id <> OLD.customer_id OR NEW.quote_date <> OLD.quote_date OR NEW.valid_until <> OLD.valid_until
     OR NEW.net_total <> OLD.net_total OR NEW.vat_total <> OLD.vat_total OR NEW.gross_total <> OLD.gross_total OR NEW.max_discount_percent <> OLD.max_discount_percent) THEN
    RAISE EXCEPTION 'sales quotation % is no longer a draft; its customer, dates and amounts cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'CANCELLED'))
    OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('APPROVED', 'DRAFT', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('CONVERTED', 'CANCELLED'))) THEN
    RAISE EXCEPTION 'sales quotation % cannot move from % to %', OLD.number, OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'APPROVED' AND OLD.status = 'SUBMITTED' THEN
    SELECT document_type, document_id, status, amount, decided_by INTO req FROM approval_requests WHERE id = NEW.approval_request_id;
    IF req.status IS DISTINCT FROM 'APPROVED' OR req.document_type <> 'sales_quotation' OR req.document_id <> NEW.id::text
       OR req.amount <> NEW.gross_total OR req.decided_by IS NULL OR req.decided_by = NEW.created_by THEN
      RAISE EXCEPTION 'sales quotation % is approved only by an approved request for %, decided by someone other than its creator', OLD.number, NEW.gross_total USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF NEW.status = 'CONVERTED' THEN
    SELECT company_id, customer_id, order_date, gross_total INTO so FROM sales_orders WHERE id = NEW.order_id;
    IF so.company_id IS DISTINCT FROM NEW.company_id OR so.customer_id IS DISTINCT FROM NEW.customer_id THEN
      RAISE EXCEPTION 'sales quotation % can only be converted into a sales order of its own company and customer', OLD.number USING ERRCODE = 'check_violation';
    END IF;
    IF so.order_date > NEW.valid_until THEN
      RAISE EXCEPTION 'sales quotation % expired on %; it cannot be converted', OLD.number, NEW.valid_until USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_quotations_guard BEFORE UPDATE ON sales_quotations FOR EACH ROW EXECUTE FUNCTION o2c_quotation_guard();
--> statement-breakpoint
CREATE FUNCTION o2c_quotation_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  q record;
BEGIN
  SELECT status, company_id, number INTO q FROM sales_quotations WHERE id = coalesce(NEW.quotation_id, OLD.quotation_id);
  IF TG_OP = 'UPDATE' AND (NEW.quotation_id <> OLD.quotation_id OR NEW.company_id <> OLD.company_id) THEN
    RAISE EXCEPTION 'a sales quotation line cannot move to another quotation' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.company_id IS DISTINCT FROM q.company_id THEN
    RAISE EXCEPTION 'a sales quotation line must belong to its quotation''s company' USING ERRCODE = 'check_violation';
  END IF;
  IF q.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'the lines of sales quotation % cannot change; it is no longer a draft', q.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_quotation_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON sales_quotation_lines FOR EACH ROW EXECUTE FUNCTION o2c_quotation_line_guard();
