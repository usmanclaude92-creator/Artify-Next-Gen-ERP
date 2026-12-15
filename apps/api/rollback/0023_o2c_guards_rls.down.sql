-- ROLLBACK for migration 0023_o2c_guards_rls (plan T-18a). Run by hand with the owner's approval, BEFORE the 0021, 0019, 0017,
-- 0015, 0013, 0011, 0009, 0006 and 0003 down scripts. Removes the order-to-cash policies, grants and guards and puts the 0021
-- control-line guard back (AR control lines are then no longer restricted). The tables and their rows stay. Also delete the 0023
-- row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS ar_open_items_guard ON ar_open_items;
DROP TRIGGER IF EXISTS customer_invoice_lines_guard ON customer_invoice_lines;
DROP TRIGGER IF EXISTS delivery_note_lines_guard ON delivery_note_lines;
DROP TRIGGER IF EXISTS customer_invoices_guard ON customer_invoices;
DROP TRIGGER IF EXISTS delivery_notes_guard ON delivery_notes;
DROP TRIGGER IF EXISTS sales_order_lines_guard ON sales_order_lines;
DROP TRIGGER IF EXISTS sales_orders_guard ON sales_orders;
DROP TRIGGER IF EXISTS customers_guard ON customers;
DROP FUNCTION IF EXISTS o2c_open_item_guard();
DROP FUNCTION IF EXISTS o2c_document_line_guard();
DROP FUNCTION IF EXISTS o2c_invoice_guard();
DROP FUNCTION IF EXISTS o2c_delivery_guard();
DROP FUNCTION IF EXISTS o2c_order_line_guard();
DROP FUNCTION IF EXISTS o2c_order_guard();
DROP FUNCTION IF EXISTS o2c_customer_guard();
DROP POLICY IF EXISTS customers_read ON customers;
DROP POLICY IF EXISTS customers_insert ON customers;
DROP POLICY IF EXISTS customers_update ON customers;
DROP POLICY IF EXISTS sales_settings_read ON sales_settings;
DROP POLICY IF EXISTS sales_orders_read ON sales_orders;
DROP POLICY IF EXISTS sales_orders_insert ON sales_orders;
DROP POLICY IF EXISTS sales_orders_update ON sales_orders;
DROP POLICY IF EXISTS sales_order_lines_read ON sales_order_lines;
DROP POLICY IF EXISTS sales_order_lines_insert ON sales_order_lines;
DROP POLICY IF EXISTS sales_order_lines_update ON sales_order_lines;
DROP POLICY IF EXISTS sales_order_lines_delete ON sales_order_lines;
DROP POLICY IF EXISTS delivery_notes_read ON delivery_notes;
DROP POLICY IF EXISTS delivery_notes_insert ON delivery_notes;
DROP POLICY IF EXISTS delivery_notes_update ON delivery_notes;
DROP POLICY IF EXISTS delivery_note_lines_read ON delivery_note_lines;
DROP POLICY IF EXISTS delivery_note_lines_insert ON delivery_note_lines;
DROP POLICY IF EXISTS delivery_note_lines_delete ON delivery_note_lines;
DROP POLICY IF EXISTS customer_invoices_read ON customer_invoices;
DROP POLICY IF EXISTS customer_invoices_insert ON customer_invoices;
DROP POLICY IF EXISTS customer_invoices_update ON customer_invoices;
DROP POLICY IF EXISTS customer_invoice_lines_read ON customer_invoice_lines;
DROP POLICY IF EXISTS customer_invoice_lines_insert ON customer_invoice_lines;
DROP POLICY IF EXISTS customer_invoice_lines_delete ON customer_invoice_lines;
DROP POLICY IF EXISTS ar_open_items_read ON ar_open_items;
DROP POLICY IF EXISTS ar_open_items_insert ON ar_open_items;
DROP POLICY IF EXISTS ar_open_items_update ON ar_open_items;
ALTER TABLE customers DISABLE ROW LEVEL SECURITY;
ALTER TABLE sales_settings DISABLE ROW LEVEL SECURITY;
ALTER TABLE sales_orders DISABLE ROW LEVEL SECURITY;
ALTER TABLE sales_order_lines DISABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_notes DISABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_note_lines DISABLE ROW LEVEL SECURITY;
ALTER TABLE customer_invoices DISABLE ROW LEVEL SECURITY;
ALTER TABLE customer_invoice_lines DISABLE ROW LEVEL SECURITY;
ALTER TABLE ar_open_items DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON customers, sales_settings, sales_orders, sales_order_lines, delivery_notes, delivery_note_lines, customer_invoices, customer_invoice_lines, ar_open_items FROM afe_app;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION p2p_control_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acc record;
  entry record;
  base_currency text;
BEGIN
  SELECT control_kind, currency, company_id INTO acc FROM gl_accounts WHERE id = NEW.account_id;
  IF acc.control_kind IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT voucher_type::text AS voucher_type, reversal_of, reference INTO entry FROM journal_entries WHERE id = NEW.entry_id;
  IF entry.reversal_of IS NOT NULL OR (acc.control_kind = 'AP' AND entry.voucher_type = 'AP_INVOICE')
     OR (acc.control_kind = 'GRIR' AND entry.voucher_type IN ('GOODS_RECEIPT', 'AP_INVOICE')) THEN
    RETURN NEW;
  END IF;
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = acc.company_id;
  IF acc.control_kind = 'AP' AND entry.voucher_type = 'FX_REVALUATION' AND entry.reference LIKE 'FXR-%'
     AND acc.currency IS NOT NULL AND trim(acc.currency) <> base_currency AND trim(NEW.currency) = base_currency THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'account is a % control account and is posted only from its sub-ledger', acc.control_kind USING ERRCODE = 'check_violation';
END;
$$;
