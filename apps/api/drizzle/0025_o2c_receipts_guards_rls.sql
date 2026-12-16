-- Plan T-18c (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-101 to D-105): row-level security, grants and integrity rules for
-- customer receipts and their allocation to AR open items. Same model as 0023. Not applied to any hosted database.
ALTER TABLE customer_receipts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE receipt_allocations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only. Nothing is deleted by request handlers; an allocation is released, not deleted.
CREATE POLICY customer_receipts_read ON customer_receipts FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY customer_receipts_insert ON customer_receipts FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY customer_receipts_update ON customer_receipts FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY receipt_allocations_read ON receipt_allocations FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY receipt_allocations_insert ON receipt_allocations FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND allocated_by = afe_user_id() AND released_at IS NULL);
--> statement-breakpoint
CREATE POLICY receipt_allocations_update ON receipt_allocations FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants: reading and inserting both tables; updating only the columns the lifecycle needs.
GRANT SELECT, INSERT ON customer_receipts, receipt_allocations TO afe_app;
--> statement-breakpoint
GRANT UPDATE (receipt_date, bank_account_id, amount, reference, notes, status, number, journal_id, reversal_journal_id, allocated_amount, posted_by, posted_by_label, posted_at) ON customer_receipts TO afe_app;
--> statement-breakpoint
GRANT UPDATE (released_at) ON receipt_allocations TO afe_app;
--> statement-breakpoint
GRANT UPDATE (settled_amount) ON ar_open_items TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON customer_receipts, receipt_allocations FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. Receipts (D-101, D-105): received into an active, reconcilable asset account of the company that is not a control account;
-- the number is set once, when the receipt posts; a posted receipt changes only by allocation or by reversal, and its allocated
-- amount always equals its allocations still in force.
CREATE FUNCTION o2c_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acc record;
  changed text;
  allocated numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'customer receipt % is %; it cannot be deleted', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT company_id, account_class::text AS account_class, is_reconcilable, is_active, control_kind INTO acc FROM gl_accounts WHERE id = NEW.bank_account_id;
  IF acc.company_id IS DISTINCT FROM NEW.company_id OR acc.account_class <> 'ASSET' OR NOT acc.is_reconcilable OR NOT acc.is_active OR acc.control_kind IS NOT NULL THEN
    RAISE EXCEPTION 'a receipt is received into an active bank or cash account of its company' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.number IS NOT NULL OR NEW.allocated_amount <> 0 THEN
      RAISE EXCEPTION 'a new receipt is a draft with no number and nothing allocated' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by OR NEW.customer_id <> OLD.customer_id THEN
    RAISE EXCEPTION 'customer receipt %: the company, customer and creator cannot change', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NOT NULL AND NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'customer receipt %: its number cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NULL AND NEW.number IS NOT NULL AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'POSTED') THEN
    RAISE EXCEPTION 'a receipt number is allocated only when the receipt posts' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'customer receipt % is %; it cannot change', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'POSTED' THEN
    IF NEW.status NOT IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'customer receipt % is posted; reverse it instead', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW)) WHERE key NOT IN ('status', 'reversal_journal_id', 'allocated_amount') AND value IS DISTINCT FROM to_jsonb(OLD)->key;
    IF changed IS NOT NULL THEN
      RAISE EXCEPTION 'customer receipt % is posted; % cannot change', OLD.number, changed USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status = 'REVERSED' AND (NEW.reversal_journal_id IS NULL OR NEW.allocated_amount <> 0) THEN
      RAISE EXCEPTION 'customer receipt % is reversed by a reversal journal, after its allocations are released', OLD.number USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.allocated_amount <> 0 THEN
    RAISE EXCEPTION 'only a posted receipt can be allocated' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO allocated FROM receipt_allocations WHERE receipt_id = NEW.id AND released_at IS NULL;
  IF NEW.allocated_amount <> allocated THEN
    RAISE EXCEPTION 'customer receipt %: the allocated amount must equal its allocations in force', coalesce(NEW.number, 'draft') USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'POSTED' AND (NEW.journal_id IS NULL OR NEW.number IS NULL) THEN
    RAISE EXCEPTION 'a customer receipt cannot be posted without its number and journal' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER customer_receipts_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_receipts FOR EACH ROW EXECUTE FUNCTION o2c_receipt_guard();
--> statement-breakpoint

-- 4. Allocations: a posted receipt to an open invoice item of the same company and customer; afterwards only released (when the
-- receipt is reversed), never edited or deleted.
CREATE FUNCTION o2c_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
--> statement-breakpoint
CREATE TRIGGER receipt_allocations_guard BEFORE INSERT OR UPDATE OR DELETE ON receipt_allocations FOR EACH ROW EXECUTE FUNCTION o2c_allocation_guard();
--> statement-breakpoint

-- 5. Open items (replaces the 0023 rule): the settled amount always equals the allocations in force; an item is CLOSED exactly when
-- it is fully settled (and reopens when a receipt is reversed); REVERSED only from OPEN with nothing settled; nothing else changes.
CREATE OR REPLACE FUNCTION o2c_open_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv record;
  settled numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT status, company_id, customer_id, currency, gross_total INTO inv FROM customer_invoices WHERE id = NEW.invoice_id;
    IF inv.status IS DISTINCT FROM 'POSTED' OR inv.company_id <> NEW.company_id OR inv.customer_id <> NEW.customer_id OR trim(inv.currency) <> trim(NEW.currency)
       OR inv.gross_total <> NEW.amount OR NEW.base_amount <> NEW.amount OR NEW.settled_amount <> 0 THEN
      RAISE EXCEPTION 'an AR open item is opened for a posted invoice, with its customer, currency and gross' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'REVERSED' OR to_jsonb(NEW) - 'status' - 'settled_amount' IS DISTINCT FROM to_jsonb(OLD) - 'status' - 'settled_amount' THEN
    RAISE EXCEPTION 'an AR open item changes only by settlement or reversal' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO settled FROM receipt_allocations WHERE open_item_id = NEW.id AND released_at IS NULL;
  IF NEW.settled_amount <> settled THEN
    RAISE EXCEPTION 'an AR open item''s settled amount must equal the allocations in force' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'REVERSED' AND (OLD.status <> 'OPEN' OR NEW.settled_amount <> 0) THEN
    RAISE EXCEPTION 'an AR open item is reversed only while open and unsettled' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status <> 'REVERSED' AND (NEW.status = 'CLOSED') <> (NEW.settled_amount = NEW.amount) THEN
    RAISE EXCEPTION 'an AR open item is closed exactly when it is fully settled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 6. AR control (D-95, D-101): customer receipts (RECEIPT vouchers posted by the AR sub-ledger) may now credit it as well.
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
  IF entry.reversal_of IS NOT NULL OR (acc.control_kind::text = 'AP' AND entry.voucher_type = 'AP_INVOICE')
     OR (acc.control_kind::text = 'GRIR' AND entry.voucher_type IN ('GOODS_RECEIPT', 'AP_INVOICE'))
     OR (acc.control_kind::text = 'AR' AND entry.voucher_type IN ('AR_INVOICE', 'RECEIPT')) THEN
    RETURN NEW;
  END IF;
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = acc.company_id;
  IF acc.control_kind::text = 'AP' AND entry.voucher_type = 'FX_REVALUATION' AND entry.reference LIKE 'FXR-%'
     AND acc.currency IS NOT NULL AND trim(acc.currency) <> base_currency AND trim(NEW.currency) = base_currency THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'account is a % control account and is posted only from its sub-ledger', acc.control_kind USING ERRCODE = 'check_violation';
END;
$$;
