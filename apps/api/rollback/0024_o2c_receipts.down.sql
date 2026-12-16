-- ROLLBACK for migration 0024_o2c_receipts (plan T-18c). DESTRUCTIVE: it deletes customer receipts and their allocations and the
-- settled amounts of AR open items. Journals posted from receipts stay in the ledger (posted journals cannot be deleted, 0008). Run
-- only after the 0025 down script, only when the rows were exported, and only with the owner's written approval. Also delete the 0024
-- row from drizzle.__drizzle_migrations.
--   DROP TABLE receipt_allocations;
--   DROP TABLE customer_receipts;
--   ALTER TABLE ar_open_items DROP CONSTRAINT ar_open_items_settled_ck;
--   ALTER TABLE ar_open_items DROP COLUMN settled_amount;
SELECT 'destructive statements are commented out on purpose' AS note;
