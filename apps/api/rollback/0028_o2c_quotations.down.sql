-- ROLLBACK for migration 0028_o2c_quotations (plan T-18e). DESTRUCTIVE: it deletes sales quotations. Sales orders converted from
-- them stay. Run only after the 0029 down script, only when the rows were exported, and only with the owner's written approval.
-- Also delete the 0028 row from drizzle.__drizzle_migrations.
--   DROP TABLE sales_quotation_lines;
--   DROP TABLE sales_quotations;
--   DROP TYPE sales_quotation_status;
SELECT 'destructive statements are commented out on purpose' AS note;
