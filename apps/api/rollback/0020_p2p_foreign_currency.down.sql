-- ROLLBACK for migration 0020_p2p_foreign_currency (plan T-17f). DESTRUCTIVE: it drops the exchange-rate and base-currency
-- columns and their values. Run only after the 0021 down script, only when the rows were exported, and only with the owner's
-- written approval. Also delete the 0020 row from drizzle.__drizzle_migrations.
--   ALTER TABLE supplier_invoice_lines DROP COLUMN clearing_base;
--   ALTER TABLE supplier_invoices DROP COLUMN exchange_rate, DROP COLUMN base_gross;
--   ALTER TABLE goods_receipt_lines DROP COLUMN base_value;
--   ALTER TABLE goods_receipts DROP COLUMN exchange_rate;
--   ALTER TABLE purchase_order_lines DROP COLUMN received_base, DROP COLUMN cleared_base;
--   ALTER TABLE purchase_orders DROP COLUMN exchange_rate, DROP COLUMN base_gross_total;
SELECT 'destructive statements are commented out on purpose' AS note;
