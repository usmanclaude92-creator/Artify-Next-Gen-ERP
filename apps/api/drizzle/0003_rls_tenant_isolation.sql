-- PROPOSED MIGRATION (plan T-09): tenant and company isolation with row-level security.
-- Not applied to any hosted database. Review: docs/security/tenant-isolation-rls.md.
--
-- Model: the API authenticates on its privileged connection (table owner, bypasses RLS) and then runs every request's
-- queries in a transaction that does `SET LOCAL ROLE afe_app` and sets the request context (app.* settings) from the
-- server-authorised session. afe_app cannot bypass RLS. Missing or empty context returns no rows (fail closed).

-- 1. The role request handlers run as. No login, no BYPASSRLS, no ownership.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    CREATE ROLE afe_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL; -- another session created it at the same moment (roles are cluster-wide)
END $$;
--> statement-breakpoint
-- The connecting (owner) role must be allowed to SET ROLE afe_app.
DO $$
BEGIN
  EXECUTE format('GRANT afe_app TO %I', current_user);
EXCEPTION WHEN OTHERS THEN
  NULL; -- already a member, or the platform grants it implicitly
END $$;
--> statement-breakpoint

-- 2. Request context readers. Unset or empty settings give NULL / empty, so every policy denies.
CREATE FUNCTION afe_tenant_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION afe_user_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION afe_is_admin() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('app.is_tenant_admin', true) = 'true', false) $$;
--> statement-breakpoint
CREATE FUNCTION afe_company_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.company_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION afe_company_ids() RETURNS uuid[] LANGUAGE sql STABLE AS
  $$ SELECT coalesce(string_to_array(nullif(current_setting('app.company_ids', true), ''), ',')::uuid[], '{}'::uuid[]) $$;
--> statement-breakpoint
-- A company-scoped row is visible when its company is visible to the user (companies policy below) and it is the
-- active company; an organisation administrator with no active company may see all companies of their tenant.
CREATE FUNCTION afe_company_in_scope(target uuid) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT target IS NOT NULL
        AND EXISTS (SELECT 1 FROM companies c WHERE c.id = target)
        AND (target = afe_company_id() OR (afe_is_admin() AND afe_company_id() IS NULL)) $$;
--> statement-breakpoint

-- 3. Row-level security on every table.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fiscal_periods ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE number_series ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE currencies ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 4. Policies (all TO afe_app only; any other non-owner role has RLS on and no policy, so it sees nothing).
CREATE POLICY currencies_read ON currencies FOR SELECT TO afe_app USING (true);
--> statement-breakpoint
CREATE POLICY tenants_read ON tenants FOR SELECT TO afe_app USING (id = afe_tenant_id());
--> statement-breakpoint
-- Users: an administrator sees the tenant's users; anyone else sees only themselves. (Business rule not specified: restrictive default.)
CREATE POLICY users_read ON users FOR SELECT TO afe_app
  USING (tenant_id = afe_tenant_id() AND (afe_is_admin() OR id = afe_user_id()));
--> statement-breakpoint
CREATE POLICY companies_read ON companies FOR SELECT TO afe_app
  USING (tenant_id = afe_tenant_id() AND (afe_is_admin() OR id = ANY (afe_company_ids())));
--> statement-breakpoint
CREATE POLICY companies_insert ON companies FOR INSERT TO afe_app
  WITH CHECK (tenant_id = afe_tenant_id() AND afe_is_admin());
--> statement-breakpoint
CREATE POLICY companies_update ON companies FOR UPDATE TO afe_app
  USING (tenant_id = afe_tenant_id() AND afe_is_admin())
  WITH CHECK (tenant_id = afe_tenant_id() AND afe_is_admin());
--> statement-breakpoint
-- Memberships: your own, or (administrator) those of companies in your tenant. Read only: changes go through System Management later (T-13).
CREATE POLICY memberships_read ON memberships FOR SELECT TO afe_app
  USING (user_id = afe_user_id() OR (afe_is_admin() AND EXISTS (SELECT 1 FROM companies c WHERE c.id = company_id)));
--> statement-breakpoint
CREATE POLICY fiscal_periods_read ON fiscal_periods FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY number_series_read ON number_series FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY number_series_update ON number_series FOR UPDATE TO afe_app
  USING (afe_company_in_scope(company_id)) WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
-- Audit trail: append and read only. Tenant-wide rows (no company) are for administrators.
CREATE POLICY audit_log_read ON audit_log FOR SELECT TO afe_app
  USING (tenant_id = afe_tenant_id() AND ((company_id IS NULL AND afe_is_admin()) OR afe_company_in_scope(company_id)));
--> statement-breakpoint
CREATE POLICY audit_log_insert ON audit_log FOR INSERT TO afe_app
  WITH CHECK (tenant_id = afe_tenant_id() AND (company_id IS NULL OR EXISTS (SELECT 1 FROM companies c WHERE c.id = company_id)));
--> statement-breakpoint
-- Attachments: company files follow the company; tenant-level files (no company) belong to administrators and their uploader.
CREATE POLICY attachments_read ON attachments FOR SELECT TO afe_app
  USING (tenant_id = afe_tenant_id() AND ((company_id IS NULL AND (afe_is_admin() OR uploaded_by = afe_user_id())) OR afe_company_in_scope(company_id)));
--> statement-breakpoint
CREATE POLICY attachments_insert ON attachments FOR INSERT TO afe_app
  WITH CHECK (tenant_id = afe_tenant_id() AND ((company_id IS NULL AND (afe_is_admin() OR uploaded_by = afe_user_id())) OR afe_company_in_scope(company_id)));
--> statement-breakpoint
-- idempotency_keys: RLS on, no policy for afe_app: the API reads and writes it on its privileged connection, scoped by tenant and user.

-- 5. Least privilege for afe_app: no DELETE, no TRUNCATE, no DDL, no write to identity tables.
GRANT USAGE ON SCHEMA public TO afe_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION afe_tenant_id(), afe_user_id(), afe_is_admin(), afe_company_id(), afe_company_ids(), afe_company_in_scope(uuid) TO afe_app;
--> statement-breakpoint
GRANT SELECT ON currencies, tenants, users, companies, memberships, fiscal_periods, number_series, audit_log, attachments TO afe_app;
--> statement-breakpoint
GRANT INSERT, UPDATE ON companies TO afe_app;
--> statement-breakpoint
GRANT INSERT ON audit_log, attachments TO afe_app;
--> statement-breakpoint
GRANT UPDATE (next_value) ON number_series TO afe_app;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE audit_log_id_seq TO afe_app;
--> statement-breakpoint

-- 6. Platform roles that exist on Supabase must not reach AFE tables through the Data API.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
    END IF;
  END LOOP;
END $$;
