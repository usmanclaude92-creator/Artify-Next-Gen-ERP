-- ROLLBACK for migration 0051_fx_settlement_guards_rls (plan T-19i). Run by hand with the owner's approval, BEFORE the 0049 down script.
-- Removes what 0051 added: the foreign-currency receipt allocation check and the base_amount grant. 0051 also REPLACED the bodies of
-- treasury_payment_guard, treasury_payment_line_guard, p2p_open_item_guard, o2c_receipt_guard, o2c_allocation_guard,
-- o2c_open_item_guard and treasury_payment_method_guard, and dropped the customer_receipts_base_currency trigger: the older
-- definitions are restored when the earlier down scripts drop those functions and their up files (0023 to 0037) are applied again.
-- The columns 0050 added stay (see 0050's down script). Also delete the 0051 row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS customer_receipts_foreign_allocated ON customer_receipts;
DROP FUNCTION IF EXISTS o2c_foreign_receipt_allocated();
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE UPDATE (base_amount) ON payment_allocations FROM afe_app;
  END IF;
END $$;
