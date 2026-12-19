-- ROLLBACK for migration 0052_branches (plan T-13e). DESTRUCTIVE: deletes all branches. Run only after the 0053 down script, only
-- when the rows were exported, and only with the owner's written approval. Also delete the 0052 row from drizzle.__drizzle_migrations.
--   DROP TABLE branches;
SELECT 'destructive statements are commented out on purpose' AS note;
