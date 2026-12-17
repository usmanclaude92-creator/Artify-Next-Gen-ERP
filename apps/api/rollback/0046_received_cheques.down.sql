-- ROLLBACK for migration 0046_received_cheques (plan T-19f). DESTRUCTIVE: it deletes the register of cheques received from customers.
-- Customer receipts and journals are not touched. The enum value POST_DATED added to cheque_status cannot be dropped by PostgreSQL
-- and stays. Run only after the 0047 down script, only when the rows were exported, and only with the owner's written approval. Also
-- delete the 0046 row from drizzle.__drizzle_migrations.
--   DROP TABLE received_cheques;
--   DROP TYPE received_cheque_status;
--   DROP INDEX issued_cheques_payment_uq;
--   CREATE UNIQUE INDEX issued_cheques_payment_uq ON issued_cheques USING btree (payment_id);
SELECT 'destructive statements are commented out on purpose' AS note;
