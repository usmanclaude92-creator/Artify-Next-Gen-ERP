-- ROLLBACK for migration 0053_users_branches_rls (plan T-13d, T-13e): removes the policies and grants that let organisation
-- administrators write users and memberships, and the row-level security of branches. Run by hand, BEFORE the older down scripts.
-- Also delete the 0053 row from drizzle.__drizzle_migrations.
DROP POLICY IF EXISTS users_insert ON users;
DROP POLICY IF EXISTS users_update ON users;
DROP POLICY IF EXISTS memberships_insert ON memberships;
DROP POLICY IF EXISTS memberships_update ON memberships;
DROP POLICY IF EXISTS memberships_delete ON memberships;
DROP POLICY IF EXISTS branches_read ON branches;
DROP POLICY IF EXISTS branches_insert ON branches;
DROP POLICY IF EXISTS branches_update ON branches;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE INSERT, UPDATE ON users FROM afe_app;
    REVOKE INSERT, UPDATE, DELETE ON memberships FROM afe_app;
    REVOKE ALL ON branches FROM afe_app;
  END IF;
END $$;
ALTER TABLE branches DISABLE ROW LEVEL SECURITY;
