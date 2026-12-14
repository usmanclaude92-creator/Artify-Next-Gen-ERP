-- ROLLBACK for migration 0005_approval_requests (plan T-14). DESTRUCTIVE: it deletes every approval request and its history.
-- Run only after 0006's down script, only when the table is empty or its rows were exported, and only with the owner's written approval.
-- Also delete the 0005 row from drizzle.__drizzle_migrations (the latest row) so drizzle can re-apply it later.
--   DROP TABLE approval_requests;
--   DROP TYPE approval_status;
SELECT 'destructive statements are commented out on purpose' AS note;
