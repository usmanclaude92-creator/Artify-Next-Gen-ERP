-- ROLLBACK for migration 0003_rls_tenant_isolation (plan T-09). NOT run automatically and NOT part of the drizzle journal.
-- Run it by hand, in one transaction, only with owner approval:  psql "$DATABASE_URL" --single-transaction -f <this file>
--
-- It removes the policies, functions and grants that 0003 added and turns RLS off again on the 10 tables, which
-- returns the database to its state after 0002. It does NOT:
--   * drop the role afe_app (roles are cluster-wide; see the optional statements at the end);
--   * restore the privileges 0003 revoked from the Supabase roles anon and authenticated (that would reopen the Data API);
--   * touch any data.
-- While RLS is off, tenant isolation relies on the API's own checks only. Deploy the API code from before T-09 (or stop
-- the API) first, because the new API refuses to start without RLS (assertRlsReady).

-- 1. Policies.
DROP POLICY IF EXISTS currencies_read ON currencies;
DROP POLICY IF EXISTS tenants_read ON tenants;
DROP POLICY IF EXISTS users_read ON users;
DROP POLICY IF EXISTS companies_read ON companies;
DROP POLICY IF EXISTS companies_insert ON companies;
DROP POLICY IF EXISTS companies_update ON companies;
DROP POLICY IF EXISTS memberships_read ON memberships;
DROP POLICY IF EXISTS fiscal_periods_read ON fiscal_periods;
DROP POLICY IF EXISTS number_series_read ON number_series;
DROP POLICY IF EXISTS number_series_update ON number_series;
DROP POLICY IF EXISTS audit_log_read ON audit_log;
DROP POLICY IF EXISTS audit_log_insert ON audit_log;
DROP POLICY IF EXISTS attachments_read ON attachments;
DROP POLICY IF EXISTS attachments_insert ON attachments;

-- 2. Row-level security off.
ALTER TABLE tenants DISABLE ROW LEVEL SECURITY;
ALTER TABLE users DISABLE ROW LEVEL SECURITY;
ALTER TABLE companies DISABLE ROW LEVEL SECURITY;
ALTER TABLE memberships DISABLE ROW LEVEL SECURITY;
ALTER TABLE fiscal_periods DISABLE ROW LEVEL SECURITY;
ALTER TABLE number_series DISABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log DISABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys DISABLE ROW LEVEL SECURITY;
ALTER TABLE attachments DISABLE ROW LEVEL SECURITY;
ALTER TABLE currencies DISABLE ROW LEVEL SECURITY;

-- 3. Grants to afe_app (only when the role exists in this cluster).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM afe_app;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM afe_app;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM afe_app;
    REVOKE USAGE ON SCHEMA public FROM afe_app;
  END IF;
END $$;

-- 4. Functions (after the policies that use them).
DROP FUNCTION IF EXISTS afe_company_in_scope(uuid);
DROP FUNCTION IF EXISTS afe_company_ids();
DROP FUNCTION IF EXISTS afe_company_id();
DROP FUNCTION IF EXISTS afe_is_admin();
DROP FUNCTION IF EXISTS afe_user_id();
DROP FUNCTION IF EXISTS afe_tenant_id();

-- 5. Record that 0003 is no longer applied, so that drizzle re-applies it later. Run by hand after checking the row:
--    SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id DESC LIMIT 1;   -- must be the 0003 row
--    DELETE FROM drizzle.__drizzle_migrations WHERE id = <that id>;

-- 6. Optional, only when no other database in the cluster uses the role:
--    REVOKE afe_app FROM <the connecting role>;
--    DROP ROLE afe_app;
