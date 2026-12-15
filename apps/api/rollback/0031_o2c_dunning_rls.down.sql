-- ROLLBACK for migration 0031_o2c_dunning_rls (plan T-18f). Run by hand with the owner's approval, BEFORE the 0030 down script.
-- Removes the dunning policies, grants and guards. The tables and their rows stay. Also delete the 0031 row from
-- drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS dunning_letters_guard ON dunning_letters;
DROP TRIGGER IF EXISTS dunning_letters_immutable ON dunning_letters;
DROP TRIGGER IF EXISTS dunning_runs_immutable ON dunning_runs;
DROP FUNCTION IF EXISTS o2c_dunning_letter_guard();
DROP FUNCTION IF EXISTS o2c_dunning_immutable();
DROP POLICY IF EXISTS dunning_runs_read ON dunning_runs;
DROP POLICY IF EXISTS dunning_runs_insert ON dunning_runs;
DROP POLICY IF EXISTS dunning_letters_read ON dunning_letters;
DROP POLICY IF EXISTS dunning_letters_insert ON dunning_letters;
ALTER TABLE dunning_runs DISABLE ROW LEVEL SECURITY;
ALTER TABLE dunning_letters DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON dunning_runs, dunning_letters FROM afe_app;
  END IF;
END $$;
