-- ROLLBACK for migration 0029_o2c_quotations_guards_rls (plan T-18e). Run by hand with the owner's approval, BEFORE the 0028 down
-- script. Removes the quotation policies, grants and guards. The tables and their rows stay. Also delete the 0029 row from
-- drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS sales_quotation_lines_guard ON sales_quotation_lines;
DROP TRIGGER IF EXISTS sales_quotations_guard ON sales_quotations;
DROP FUNCTION IF EXISTS o2c_quotation_line_guard();
DROP FUNCTION IF EXISTS o2c_quotation_guard();
DROP POLICY IF EXISTS sales_quotations_read ON sales_quotations;
DROP POLICY IF EXISTS sales_quotations_insert ON sales_quotations;
DROP POLICY IF EXISTS sales_quotations_update ON sales_quotations;
DROP POLICY IF EXISTS sales_quotation_lines_read ON sales_quotation_lines;
DROP POLICY IF EXISTS sales_quotation_lines_insert ON sales_quotation_lines;
DROP POLICY IF EXISTS sales_quotation_lines_delete ON sales_quotation_lines;
ALTER TABLE sales_quotations DISABLE ROW LEVEL SECURITY;
ALTER TABLE sales_quotation_lines DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON sales_quotations, sales_quotation_lines FROM afe_app;
  END IF;
END $$;
