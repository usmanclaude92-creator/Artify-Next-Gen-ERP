-- ROLLBACK for migration 0019_p2p_service_inspection_close_rls (plan T-17e). Run by hand with the owner's approval, BEFORE the 0017,
-- 0015, 0013, 0011, 0009, 0006 and 0003 down scripts. Removes the T-17e guards and grants and puts the 0013 receipt line guard
-- back. The columns and their values stay. Also delete the 0019 row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS supplier_credit_notes_closed_po_guard ON supplier_credit_notes;
DROP TRIGGER IF EXISTS purchase_returns_closed_po_guard ON purchase_returns;
DROP TRIGGER IF EXISTS supplier_invoices_closed_po_guard ON supplier_invoices;
DROP TRIGGER IF EXISTS goods_receipts_closed_po_guard ON goods_receipts;
DROP TRIGGER IF EXISTS purchase_order_lines_kind_guard ON purchase_order_lines;
DROP TRIGGER IF EXISTS purchase_orders_close_guard ON purchase_orders;
DROP TRIGGER IF EXISTS goods_receipts_inspection_guard ON goods_receipts;
DROP TRIGGER IF EXISTS goods_receipt_lines_guard ON goods_receipt_lines;
DROP FUNCTION IF EXISTS p2p_closed_po_document_guard();
DROP FUNCTION IF EXISTS p2p_po_line_kind_guard();
DROP FUNCTION IF EXISTS p2p_po_close_guard();
DROP FUNCTION IF EXISTS p2p_receipt_inspection_guard();
DROP FUNCTION IF EXISTS p2p_receipt_line_guard();
DO $$
BEGIN
  IF to_regprocedure('p2p_document_line_guard()') IS NOT NULL THEN
    EXECUTE 'CREATE TRIGGER goods_receipt_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON goods_receipt_lines FOR EACH ROW EXECUTE FUNCTION p2p_document_line_guard()';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE UPDATE (closed_by, closed_by_label, closed_at, close_reason) ON purchase_orders FROM afe_app;
    REVOKE UPDATE (quantity_accepted, quantity_rejected, inspection, inspection_note, inspected_by, inspected_by_label, inspected_at) ON goods_receipt_lines FROM afe_app;
  END IF;
END $$;
