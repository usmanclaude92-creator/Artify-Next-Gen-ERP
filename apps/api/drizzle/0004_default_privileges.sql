-- PROPOSED MIGRATION (plan T-09, owner-approved item): stop Supabase's default privileges from exposing FUTURE tables.
-- On Supabase, tables, sequences and functions that the connecting role creates in schema public are granted to anon and
-- authenticated by default (the Data API roles). Migration 0003 revokes them on the tables that exist; this removes the default
-- for the connecting role's future objects, so a new AFE table is closed to the Data API unless a migration opens it on purpose.
-- Only the connecting role's defaults can be changed here (objects created by supabase_admin are not ours). Not applied anywhere.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;
