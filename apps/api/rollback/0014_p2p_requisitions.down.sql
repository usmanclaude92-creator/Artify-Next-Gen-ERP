-- ROLLBACK for migration 0014_p2p_requisitions (plan T-17c). DESTRUCTIVE: it deletes purchase requisitions and the link from
-- purchase order lines to them. Run only after the 0015 down script, only when the rows were exported, and only with the
-- owner's written approval. Also delete the 0014 row from drizzle.__drizzle_migrations.
--   ALTER TABLE purchase_order_lines DROP COLUMN requisition_line_id;
--   DROP TABLE purchase_requisition_lines;
--   DROP TABLE purchase_requisitions;
--   DROP TYPE purchase_requisition_status;
SELECT 'destructive statements are commented out on purpose' AS note;
