-- ROLLBACK for migration 0007_finance_ledger_core (plan T-16a). DESTRUCTIVE: it deletes the chart of accounts and every journal.
-- Run only after the 0009 and 0008 down scripts, only when the tables are empty or their rows were exported, and only with the
-- owner's written approval. Also delete the 0007 row from drizzle.__drizzle_migrations so drizzle can re-apply it later.
--   DROP TABLE journal_lines;
--   DROP TABLE journal_entries;
--   DROP TABLE gl_accounts;
--   DROP TYPE journal_type;
--   DROP TYPE journal_status;
--   DROP TYPE account_class;
SELECT 'destructive statements are commented out on purpose' AS note;
