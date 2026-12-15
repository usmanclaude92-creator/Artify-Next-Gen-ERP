-- ROLLBACK for migration 0017_p2p_returns_credit_notes_rls (plan T-17d). Run by hand with the owner's approval, BEFORE the 0015,
-- 0013, 0011, 0009, 0006 and 0003 down scripts. Removes the return and note policies, grants and guards. The tables and their
-- rows stay. Also delete the 0017 row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS ap_open_items_source_guard ON ap_open_items;
DROP TRIGGER IF EXISTS supplier_credit_note_lines_guard ON supplier_credit_note_lines;
DROP TRIGGER IF EXISTS purchase_return_lines_guard ON purchase_return_lines;
DROP TRIGGER IF EXISTS supplier_credit_notes_source_guard ON supplier_credit_notes;
DROP TRIGGER IF EXISTS purchase_returns_source_guard ON purchase_returns;
DROP TRIGGER IF EXISTS supplier_credit_notes_guard ON supplier_credit_notes;
DROP TRIGGER IF EXISTS purchase_returns_guard ON purchase_returns;
DROP FUNCTION IF EXISTS p2p_open_item_source_guard();
DROP FUNCTION IF EXISTS p2p_return_note_line_guard();
DROP FUNCTION IF EXISTS p2p_return_note_source_guard();
DROP POLICY IF EXISTS purchase_returns_read ON purchase_returns;
DROP POLICY IF EXISTS purchase_returns_insert ON purchase_returns;
DROP POLICY IF EXISTS purchase_returns_update ON purchase_returns;
DROP POLICY IF EXISTS purchase_return_lines_read ON purchase_return_lines;
DROP POLICY IF EXISTS purchase_return_lines_insert ON purchase_return_lines;
DROP POLICY IF EXISTS purchase_return_lines_update ON purchase_return_lines;
DROP POLICY IF EXISTS supplier_credit_notes_read ON supplier_credit_notes;
DROP POLICY IF EXISTS supplier_credit_notes_insert ON supplier_credit_notes;
DROP POLICY IF EXISTS supplier_credit_notes_update ON supplier_credit_notes;
DROP POLICY IF EXISTS supplier_credit_note_lines_read ON supplier_credit_note_lines;
DROP POLICY IF EXISTS supplier_credit_note_lines_insert ON supplier_credit_note_lines;
DROP POLICY IF EXISTS supplier_credit_note_lines_update ON supplier_credit_note_lines;
ALTER TABLE purchase_returns DISABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_return_lines DISABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_credit_notes DISABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_credit_note_lines DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON purchase_returns, purchase_return_lines, supplier_credit_notes, supplier_credit_note_lines FROM afe_app;
  END IF;
END $$;
