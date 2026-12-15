-- ROLLBACK for migration 0030_o2c_dunning (plan T-18f). DESTRUCTIVE: it deletes the record of issued dunning letters. Run only
-- after the 0031 down script, only when the rows were exported, and only with the owner's written approval. Also delete the 0030
-- row from drizzle.__drizzle_migrations.
--   DROP TABLE dunning_letters;
--   DROP TABLE dunning_runs;
SELECT 'destructive statements are commented out on purpose' AS note;
