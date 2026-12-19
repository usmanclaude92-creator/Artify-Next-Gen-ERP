-- Plan T-13d and T-13e (first slices): organisation administrators manage users and their company memberships through the API,
-- and branches become a table with row-level security. Not applied to production. Defaults flagged in docs/adr/0003.
CREATE POLICY users_insert ON users FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_is_admin());
--> statement-breakpoint
CREATE POLICY users_update ON users FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_is_admin()) WITH CHECK (tenant_id = afe_tenant_id() AND afe_is_admin());
--> statement-breakpoint
CREATE POLICY memberships_insert ON memberships FOR INSERT TO afe_app WITH CHECK (afe_is_admin() AND EXISTS (SELECT 1 FROM companies c WHERE c.id = company_id) AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_id));
--> statement-breakpoint
CREATE POLICY memberships_update ON memberships FOR UPDATE TO afe_app USING (afe_is_admin() AND EXISTS (SELECT 1 FROM companies c WHERE c.id = company_id)) WITH CHECK (afe_is_admin() AND EXISTS (SELECT 1 FROM companies c WHERE c.id = company_id));
--> statement-breakpoint
CREATE POLICY memberships_delete ON memberships FOR DELETE TO afe_app USING (afe_is_admin() AND EXISTS (SELECT 1 FROM companies c WHERE c.id = company_id));
--> statement-breakpoint
GRANT INSERT ON users TO afe_app;
--> statement-breakpoint
GRANT UPDATE (subject, email, full_name, status, is_tenant_admin) ON users TO afe_app;
--> statement-breakpoint
GRANT INSERT, DELETE ON memberships TO afe_app;
--> statement-breakpoint
GRANT UPDATE (roles, approval_limit) ON memberships TO afe_app;
--> statement-breakpoint
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY branches_read ON branches FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY branches_insert ON branches FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY branches_update ON branches FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
GRANT SELECT, INSERT ON branches TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, manager, address, phone, email, is_tax_branch, is_active, updated_at) ON branches TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON branches FROM %I', r);
    END IF;
  END LOOP;
END $$;
