-- Plan T-17c (docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-56 to D-59): row-level security, grants and integrity rules
-- for purchase requisitions. Same model as 0013. Not applied to any hosted database.
ALTER TABLE purchase_requisitions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE purchase_requisition_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only; a requisition is created as a DRAFT by the signed-in user.
CREATE POLICY purchase_requisitions_read ON purchase_requisitions FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_requisitions_insert ON purchase_requisitions FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY purchase_requisitions_update ON purchase_requisitions FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_requisition_lines_read ON purchase_requisition_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_requisition_lines_insert ON purchase_requisition_lines FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY purchase_requisition_lines_delete ON purchase_requisition_lines FOR DELETE TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants: lines are replaced (deleted and inserted) while the requisition is a draft, never updated.
GRANT SELECT, INSERT ON purchase_requisitions, purchase_requisition_lines TO afe_app;
--> statement-breakpoint
GRANT DELETE ON purchase_requisition_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (title, needed_by, notes, status, estimated_total, approval_request_id, approved_by, approved_by_label, po_id) ON purchase_requisitions TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON purchase_requisitions, purchase_requisition_lines FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. A requisition changes only along DRAFT -> SUBMITTED -> APPROVED -> CONVERTED (or back to DRAFT on rejection, or CANCELLED);
-- CONVERTED and CANCELLED never change; after DRAFT its amount and dates are fixed; it is converted only into a purchase order of
-- its own company. These hold for every role, so they hold even if the API is bypassed.
CREATE FUNCTION p2p_pr_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  allowed boolean;
  po_company uuid;
BEGIN
  IF OLD.status IN ('CONVERTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'purchase requisition % is %; it cannot change', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.created_by <> OLD.created_by OR NEW.currency <> OLD.currency THEN
    RAISE EXCEPTION 'the company, number, currency and requester of purchase requisition % cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.estimated_total <> OLD.estimated_total OR NEW.needed_by IS DISTINCT FROM OLD.needed_by OR NEW.title <> OLD.title) THEN
    RAISE EXCEPTION 'purchase requisition % is no longer a draft; its title, date and amount cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  allowed := NEW.status = OLD.status
    OR (OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'CANCELLED'))
    OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('APPROVED', 'DRAFT', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('CONVERTED', 'CANCELLED'));
  IF NOT allowed THEN
    RAISE EXCEPTION 'purchase requisition % cannot go from % to %', OLD.number, OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'CONVERTED' THEN
    SELECT company_id INTO po_company FROM purchase_orders WHERE id = NEW.po_id;
    IF po_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'purchase requisition % can only be converted into a purchase order of its own company', OLD.number USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_requisitions_guard BEFORE UPDATE ON purchase_requisitions FOR EACH ROW EXECUTE FUNCTION p2p_pr_guard();
--> statement-breakpoint
CREATE FUNCTION p2p_pr_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pr record;
BEGIN
  SELECT status, company_id, number INTO pr FROM purchase_requisitions WHERE id = coalesce(NEW.requisition_id, OLD.requisition_id);
  IF TG_OP = 'UPDATE' AND (NEW.requisition_id <> OLD.requisition_id OR NEW.company_id <> OLD.company_id) THEN
    RAISE EXCEPTION 'a purchase requisition line cannot move to another requisition' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.company_id IS DISTINCT FROM pr.company_id THEN
    RAISE EXCEPTION 'a purchase requisition line must belong to its requisition''s company' USING ERRCODE = 'check_violation';
  END IF;
  IF pr.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'the lines of purchase requisition % cannot change; it is no longer a draft', pr.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_requisition_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON purchase_requisition_lines FOR EACH ROW EXECUTE FUNCTION p2p_pr_line_guard();
--> statement-breakpoint
-- A purchase order line may point only at a requisition line of its own company.
CREATE FUNCTION p2p_po_line_requisition_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_company uuid;
BEGIN
  IF NEW.requisition_line_id IS NOT NULL THEN
    SELECT company_id INTO line_company FROM purchase_requisition_lines WHERE id = NEW.requisition_line_id;
    IF line_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'a purchase order line can only come from a requisition line of its own company' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_requisition_guard BEFORE INSERT OR UPDATE ON purchase_order_lines FOR EACH ROW EXECUTE FUNCTION p2p_po_line_requisition_guard();
