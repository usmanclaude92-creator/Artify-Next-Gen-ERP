-- ROLLBACK for migration 0004_default_privileges (plan T-09). Run by hand, with the owner's approval, only if Data API access to
-- future tables is wanted again (it is not recommended: a future table without RLS would become reachable by anon and authenticated).
-- Also delete the 0004 row from drizzle.__drizzle_migrations (the latest row) so drizzle can re-apply it later.
-- Restoring Supabase's original defaults (current role's objects only):
--   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
--   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
--   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;
-- Existing tables keep whatever grants they have; this script never touches them.
SELECT 'nothing to run automatically' AS note;
