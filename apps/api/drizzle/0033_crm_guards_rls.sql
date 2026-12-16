-- Plan T-18g (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-120 to D-123): row-level security, grants and integrity rules for
-- CRM leads, opportunities and activities. No ledger effect. Nothing is deleted by the application role. Not applied to any hosted
-- database.
ALTER TABLE crm_leads ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crm_opportunities ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crm_activities ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only; a lead starts NEW, an opportunity starts open, both created by the signed-in user.
CREATE POLICY crm_leads_read ON crm_leads FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY crm_leads_insert ON crm_leads FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'NEW');
--> statement-breakpoint
CREATE POLICY crm_leads_update ON crm_leads FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY crm_opportunities_read ON crm_opportunities FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY crm_opportunities_insert ON crm_opportunities FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND stage IN ('PROSPECTING', 'PROPOSAL', 'NEGOTIATION'));
--> statement-breakpoint
CREATE POLICY crm_opportunities_update ON crm_opportunities FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY crm_activities_read ON crm_activities FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY crm_activities_insert ON crm_activities FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND completed_on IS NULL);
--> statement-breakpoint
CREATE POLICY crm_activities_update ON crm_activities FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants: no DELETE (default D-122: a lead is disqualified, an opportunity lost, never removed); updates by column only.
GRANT SELECT, INSERT ON crm_leads, crm_opportunities, crm_activities TO afe_app;
--> statement-breakpoint
GRANT UPDATE (organisation, contact_name, contact_email, contact_phone, source, estimated_value, status, notes, opportunity_id, disqualify_reason) ON crm_leads TO afe_app;
--> statement-breakpoint
GRANT UPDATE (title, customer_id, prospect_name, amount, probability, stage, expected_close_date, quotation_id, lost_reason, closed_on) ON crm_opportunities TO afe_app;
--> statement-breakpoint
GRANT UPDATE (activity_type, subject, due_date, completed_on, outcome) ON crm_activities TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON crm_leads, crm_opportunities, crm_activities FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. A lead moves NEW -> QUALIFIED -> CONVERTED, or to DISQUALIFIED; the last two are final. CONVERTED needs the opportunity made
-- from it, in the same company.
CREATE FUNCTION crm_lead_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('CONVERTED', 'DISQUALIFIED') THEN
      RAISE EXCEPTION 'lead % is %; it can no longer change', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
         (OLD.status = 'NEW' AND NEW.status IN ('QUALIFIED', 'DISQUALIFIED'))
      OR (OLD.status = 'QUALIFIED' AND NEW.status IN ('CONVERTED', 'DISQUALIFIED'))) THEN
      RAISE EXCEPTION 'a % lead cannot become %', lower(OLD.status::text), lower(NEW.status::text) USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status = 'CONVERTED' AND NOT EXISTS (SELECT 1 FROM crm_opportunities o WHERE o.id = NEW.opportunity_id AND o.company_id = NEW.company_id AND o.lead_id = NEW.id) THEN
    RAISE EXCEPTION 'a lead is converted only into an opportunity of its company made from it' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER crm_leads_guard BEFORE INSERT OR UPDATE ON crm_leads FOR EACH ROW EXECUTE FUNCTION crm_lead_guard();
--> statement-breakpoint

-- 4. An opportunity: WON and LOST are final; its customer, quotation and lead belong to its company; a quotation is for its customer;
-- an opportunity is made from a lead only while the lead is QUALIFIED, and the lead link never changes.
CREATE FUNCTION crm_opportunity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.stage IN ('WON', 'LOST') THEN
      RAISE EXCEPTION 'opportunity % is %; it can no longer change', OLD.number, lower(OLD.stage::text) USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW.lead_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM crm_leads l WHERE l.id = NEW.lead_id AND l.company_id = NEW.company_id AND l.status = 'QUALIFIED') THEN
    RAISE EXCEPTION 'an opportunity is made only from a qualified lead of its company' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.customer_id IS NOT NULL AND NEW.company_id IS DISTINCT FROM (SELECT company_id FROM customers WHERE id = NEW.customer_id) THEN
    RAISE EXCEPTION 'an opportunity''s customer must belong to its company' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.quotation_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM sales_quotations q WHERE q.id = NEW.quotation_id AND q.company_id = NEW.company_id AND q.customer_id = NEW.customer_id) THEN
    RAISE EXCEPTION 'an opportunity''s quotation must be for its customer, in its company' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER crm_opportunities_guard BEFORE INSERT OR UPDATE ON crm_opportunities FOR EACH ROW EXECUTE FUNCTION crm_opportunity_guard();
--> statement-breakpoint
CREATE FUNCTION crm_opportunity_lead_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.lead_id IS DISTINCT FROM OLD.lead_id THEN
    RAISE EXCEPTION 'an opportunity''s lead cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER crm_opportunities_lead_fixed BEFORE UPDATE OF lead_id ON crm_opportunities FOR EACH ROW EXECUTE FUNCTION crm_opportunity_lead_fixed();
--> statement-breakpoint

-- 5. An activity belongs to the company of what it is about, and is kept as it was once completed.
CREATE FUNCTION crm_activity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.completed_on IS NOT NULL THEN
    RAISE EXCEPTION 'a completed activity is kept as it was' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.lead_id IS NOT NULL AND NEW.company_id IS DISTINCT FROM (SELECT company_id FROM crm_leads WHERE id = NEW.lead_id))
     OR (NEW.opportunity_id IS NOT NULL AND NEW.company_id IS DISTINCT FROM (SELECT company_id FROM crm_opportunities WHERE id = NEW.opportunity_id))
     OR (NEW.customer_id IS NOT NULL AND NEW.company_id IS DISTINCT FROM (SELECT company_id FROM customers WHERE id = NEW.customer_id)) THEN
    RAISE EXCEPTION 'an activity must belong to the company of the lead, opportunity or customer it is about' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER crm_activities_guard BEFORE INSERT OR UPDATE ON crm_activities FOR EACH ROW EXECUTE FUNCTION crm_activity_guard();
