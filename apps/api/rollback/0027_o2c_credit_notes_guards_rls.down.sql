-- ROLLBACK for migration 0027_o2c_credit_notes_guards_rls (plan T-18d). Run by hand with the owner's approval, BEFORE the 0025
-- down script and the 0026 one. Removes the credit note policies, grants and guards and puts the 0025 allocation guard back. The
-- tables and their rows stay. Also delete the 0027 row from drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS customer_credit_note_lines_guard ON customer_credit_note_lines;
DROP TRIGGER IF EXISTS customer_credit_notes_guard ON customer_credit_notes;
DROP FUNCTION IF EXISTS o2c_credit_note_line_guard();
DROP FUNCTION IF EXISTS o2c_credit_note_guard();
DROP POLICY IF EXISTS customer_credit_notes_read ON customer_credit_notes;
DROP POLICY IF EXISTS customer_credit_notes_insert ON customer_credit_notes;
DROP POLICY IF EXISTS customer_credit_notes_update ON customer_credit_notes;
DROP POLICY IF EXISTS customer_credit_note_lines_read ON customer_credit_note_lines;
DROP POLICY IF EXISTS customer_credit_note_lines_insert ON customer_credit_note_lines;
DROP POLICY IF EXISTS customer_credit_note_lines_delete ON customer_credit_note_lines;
ALTER TABLE customer_credit_notes DISABLE ROW LEVEL SECURITY;
ALTER TABLE customer_credit_note_lines DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON customer_credit_notes, customer_credit_note_lines FROM afe_app;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION o2c_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rc record;
  item record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an allocation is never deleted; reverse its receipt to release it' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT status, company_id, customer_id INTO rc FROM customer_receipts WHERE id = NEW.receipt_id;
    SELECT status, company_id, customer_id INTO item FROM ar_open_items WHERE id = NEW.open_item_id;
    IF rc.status IS DISTINCT FROM 'POSTED' OR item.status IS DISTINCT FROM 'OPEN' OR rc.company_id <> NEW.company_id OR item.company_id <> NEW.company_id OR rc.customer_id <> item.customer_id THEN
      RAISE EXCEPTION 'a receipt is allocated only when posted, to an open item of the same customer and company' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR to_jsonb(NEW) - 'released_at' IS DISTINCT FROM to_jsonb(OLD) - 'released_at' THEN
    RAISE EXCEPTION 'an allocation is only released, once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
