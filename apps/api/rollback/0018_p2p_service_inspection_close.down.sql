-- ROLLBACK for migration 0018_p2p_service_inspection_close (plan T-17e). DESTRUCTIVE: it drops the service, inspection and close
-- columns and their values. Run only after the 0019 down script, only when the rows were exported, and only with the owner's
-- written approval. Also delete the 0018 row from drizzle.__drizzle_migrations.
--   ALTER TABLE purchase_order_lines DROP CONSTRAINT purchase_order_lines_inspection_ck;
--   ALTER TABLE purchase_order_lines DROP COLUMN line_type, DROP COLUMN inspection_required;
--   ALTER TABLE goods_receipt_lines DROP COLUMN inspection, DROP COLUMN inspection_note, DROP COLUMN inspected_by, DROP COLUMN inspected_by_label, DROP COLUMN inspected_at;
--   ALTER TABLE purchase_orders DROP COLUMN closed_by, DROP COLUMN closed_by_label, DROP COLUMN closed_at, DROP COLUMN close_reason;
--   DROP TYPE inspection_status;
--   DROP TYPE po_line_type;
SELECT 'destructive statements are commented out on purpose' AS note;
