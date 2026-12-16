-- ROLLBACK for migration 0034_o2c_foreign_currency (plan T-18h). DESTRUCTIVE: it drops the rate and base amounts of sales documents.
-- Run only after the 0035 down script, only when no foreign-currency sales document exists, and only with the owner's written
-- approval. Also delete the 0034 row from drizzle.__drizzle_migrations.
--   ALTER TABLE customer_invoices DROP COLUMN base_gross, DROP COLUMN exchange_rate;
--   ALTER TABLE sales_quotations DROP COLUMN base_gross_total, DROP COLUMN exchange_rate;
--   ALTER TABLE sales_orders DROP COLUMN base_gross_total, DROP COLUMN exchange_rate;
SELECT 'destructive statements are commented out on purpose' AS note;
