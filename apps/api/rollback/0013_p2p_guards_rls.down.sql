-- ROLLBACK for migration 0013_p2p_guards_rls (plan T-17a). Run by hand with the owner's approval, BEFORE the 0011, 0009, 0006 and
-- 0003 down scripts. Removes the procure-to-pay policies, grants and guards and the control-account line guard. The tables and
-- their rows stay. Also delete the 0013 row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS journal_lines_control_guard ON journal_lines;
DROP TRIGGER IF EXISTS gl_accounts_control_kind_guard ON gl_accounts;
DROP TRIGGER IF EXISTS posting_events_append_only ON posting_events;
DROP TRIGGER IF EXISTS ap_open_items_guard ON ap_open_items;
DROP TRIGGER IF EXISTS supplier_invoice_lines_guard ON supplier_invoice_lines;
DROP TRIGGER IF EXISTS goods_receipt_lines_guard ON goods_receipt_lines;
DROP TRIGGER IF EXISTS supplier_invoices_guard ON supplier_invoices;
DROP TRIGGER IF EXISTS goods_receipts_guard ON goods_receipts;
DROP TRIGGER IF EXISTS purchase_order_lines_guard ON purchase_order_lines;
DROP TRIGGER IF EXISTS purchase_orders_guard ON purchase_orders;
DROP FUNCTION IF EXISTS p2p_control_line_guard();
DROP FUNCTION IF EXISTS p2p_control_kind_guard();
DROP FUNCTION IF EXISTS p2p_append_only();
DROP FUNCTION IF EXISTS p2p_open_item_guard();
DROP FUNCTION IF EXISTS p2p_document_line_guard();
DROP FUNCTION IF EXISTS p2p_document_guard();
DROP FUNCTION IF EXISTS p2p_po_line_guard();
DROP FUNCTION IF EXISTS p2p_po_guard();
DROP POLICY IF EXISTS suppliers_read ON suppliers;
DROP POLICY IF EXISTS suppliers_insert ON suppliers;
DROP POLICY IF EXISTS suppliers_update ON suppliers;
DROP POLICY IF EXISTS procurement_settings_read ON procurement_settings;
DROP POLICY IF EXISTS purchase_orders_read ON purchase_orders;
DROP POLICY IF EXISTS purchase_orders_insert ON purchase_orders;
DROP POLICY IF EXISTS purchase_orders_update ON purchase_orders;
DROP POLICY IF EXISTS purchase_order_lines_read ON purchase_order_lines;
DROP POLICY IF EXISTS purchase_order_lines_insert ON purchase_order_lines;
DROP POLICY IF EXISTS purchase_order_lines_update ON purchase_order_lines;
DROP POLICY IF EXISTS purchase_order_lines_delete ON purchase_order_lines;
DROP POLICY IF EXISTS goods_receipts_read ON goods_receipts;
DROP POLICY IF EXISTS goods_receipts_insert ON goods_receipts;
DROP POLICY IF EXISTS goods_receipts_update ON goods_receipts;
DROP POLICY IF EXISTS goods_receipt_lines_read ON goods_receipt_lines;
DROP POLICY IF EXISTS goods_receipt_lines_insert ON goods_receipt_lines;
DROP POLICY IF EXISTS goods_receipt_lines_update ON goods_receipt_lines;
DROP POLICY IF EXISTS goods_receipt_lines_delete ON goods_receipt_lines;
DROP POLICY IF EXISTS supplier_invoices_read ON supplier_invoices;
DROP POLICY IF EXISTS supplier_invoices_insert ON supplier_invoices;
DROP POLICY IF EXISTS supplier_invoices_update ON supplier_invoices;
DROP POLICY IF EXISTS supplier_invoice_lines_read ON supplier_invoice_lines;
DROP POLICY IF EXISTS supplier_invoice_lines_insert ON supplier_invoice_lines;
DROP POLICY IF EXISTS supplier_invoice_lines_update ON supplier_invoice_lines;
DROP POLICY IF EXISTS supplier_invoice_lines_delete ON supplier_invoice_lines;
DROP POLICY IF EXISTS ap_open_items_read ON ap_open_items;
DROP POLICY IF EXISTS ap_open_items_insert ON ap_open_items;
DROP POLICY IF EXISTS ap_open_items_update ON ap_open_items;
DROP POLICY IF EXISTS posting_events_read ON posting_events;
DROP POLICY IF EXISTS posting_events_insert ON posting_events;
ALTER TABLE suppliers DISABLE ROW LEVEL SECURITY;
ALTER TABLE procurement_settings DISABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders DISABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_lines DISABLE ROW LEVEL SECURITY;
ALTER TABLE goods_receipts DISABLE ROW LEVEL SECURITY;
ALTER TABLE goods_receipt_lines DISABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_invoices DISABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_invoice_lines DISABLE ROW LEVEL SECURITY;
ALTER TABLE ap_open_items DISABLE ROW LEVEL SECURITY;
ALTER TABLE posting_events DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON suppliers, procurement_settings, purchase_orders, purchase_order_lines, goods_receipts, goods_receipt_lines, supplier_invoices, supplier_invoice_lines, ap_open_items, posting_events FROM afe_app;
  END IF;
END $$;
