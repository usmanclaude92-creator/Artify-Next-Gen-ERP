-- ROLLBACK for migration 0015_p2p_requisitions_rls (plan T-17c). Run by hand with the owner's approval, BEFORE the 0013, 0011,
-- 0009, 0006 and 0003 down scripts. Removes the requisition policies, grants and guards. The tables and their rows stay.
-- Also delete the 0015 row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS purchase_order_lines_requisition_guard ON purchase_order_lines;
DROP TRIGGER IF EXISTS purchase_requisition_lines_guard ON purchase_requisition_lines;
DROP TRIGGER IF EXISTS purchase_requisitions_guard ON purchase_requisitions;
DROP FUNCTION IF EXISTS p2p_po_line_requisition_guard();
DROP FUNCTION IF EXISTS p2p_pr_line_guard();
DROP FUNCTION IF EXISTS p2p_pr_guard();
DROP POLICY IF EXISTS purchase_requisitions_read ON purchase_requisitions;
DROP POLICY IF EXISTS purchase_requisitions_insert ON purchase_requisitions;
DROP POLICY IF EXISTS purchase_requisitions_update ON purchase_requisitions;
DROP POLICY IF EXISTS purchase_requisition_lines_read ON purchase_requisition_lines;
DROP POLICY IF EXISTS purchase_requisition_lines_insert ON purchase_requisition_lines;
DROP POLICY IF EXISTS purchase_requisition_lines_delete ON purchase_requisition_lines;
ALTER TABLE purchase_requisitions DISABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_requisition_lines DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON purchase_requisitions, purchase_requisition_lines FROM afe_app;
  END IF;
END $$;
