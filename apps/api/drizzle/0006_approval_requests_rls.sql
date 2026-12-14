-- PROPOSED MIGRATION (plan T-14): row-level security for approval_requests, same model as 0003. Not applied to any hosted database.
ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY approval_requests_read ON approval_requests FOR SELECT TO afe_app
  USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
-- A request is created in the active company by the signed-in user themselves, and starts PENDING.
CREATE POLICY approval_requests_insert ON approval_requests FOR INSERT TO afe_app
  WITH CHECK (tenant_id = afe_tenant_id() AND requested_by = afe_user_id() AND afe_company_in_scope(company_id) AND status = 'PENDING');
--> statement-breakpoint
-- Only an open request can be decided; the row must stay in the same tenant and company scope.
CREATE POLICY approval_requests_update ON approval_requests FOR UPDATE TO afe_app
  USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND status = 'PENDING')
  WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
GRANT SELECT, INSERT ON approval_requests TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, decided_by, decided_at, decision_note) ON approval_requests TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON approval_requests FROM %I', r);
    END IF;
  END LOOP;
END $$;
