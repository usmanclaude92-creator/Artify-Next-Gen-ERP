-- ROLLBACK for migration 0006_approval_requests_rls (plan T-14). Run by hand with the owner's approval, BEFORE the 0003 down script.
-- Removes the policies, turns RLS off and revokes the grants on approval_requests. The table and its rows stay.
-- Also delete the 0006 row from drizzle.__drizzle_migrations (the latest row) so drizzle can re-apply it later.
DROP POLICY IF EXISTS approval_requests_read ON approval_requests;
DROP POLICY IF EXISTS approval_requests_insert ON approval_requests;
DROP POLICY IF EXISTS approval_requests_update ON approval_requests;
ALTER TABLE approval_requests DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON approval_requests FROM afe_app;
  END IF;
END $$;
