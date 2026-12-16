-- Plan T-19a (docs/adr/0008-t19-banking-treasury-plan.md, defaults D-129 to D-138): row-level security, grants and integrity rules
-- for banks, bank accounts, signatories, supplier payments and their lines, the settled amount of AP open items, and the BANK control
-- marker on the GL account of a bank account. Same model as 0023 and 0025. Not applied to any hosted database.
ALTER TABLE banks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_account_signatories ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE supplier_payments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_allocations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only. Nothing is deleted by request handlers.
CREATE POLICY banks_read ON banks FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY banks_insert ON banks FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY banks_update ON banks FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_accounts_read ON bank_accounts FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_accounts_insert ON bank_accounts FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'ACTIVE');
--> statement-breakpoint
CREATE POLICY bank_accounts_update ON bank_accounts FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_account_signatories_read ON bank_account_signatories FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_account_signatories_insert ON bank_account_signatories FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND is_active);
--> statement-breakpoint
CREATE POLICY bank_account_signatories_update ON bank_account_signatories FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_payments_read ON supplier_payments FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_payments_insert ON supplier_payments FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY supplier_payments_update ON supplier_payments FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY payment_allocations_read ON payment_allocations FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY payment_allocations_insert ON payment_allocations FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND released_at IS NULL);
--> statement-breakpoint
CREATE POLICY payment_allocations_update ON payment_allocations FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants: reading and inserting; updating only the columns the lifecycle needs. No DELETE.
GRANT SELECT, INSERT ON banks, bank_accounts, bank_account_signatories, supplier_payments, payment_allocations TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, swift_code, country, is_active) ON banks TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, status) ON bank_accounts TO afe_app;
--> statement-breakpoint
GRANT UPDATE (is_active, valid_to) ON bank_account_signatories TO afe_app;
--> statement-breakpoint
GRANT UPDATE (payment_date, reference, notes, status, number, approval_request_id, journal_id, reversal_journal_id, approved_by, approved_by_label, posted_by, posted_by_label, posted_at, reversal_reason) ON supplier_payments TO afe_app;
--> statement-breakpoint
GRANT UPDATE (released_at) ON payment_allocations TO afe_app;
--> statement-breakpoint
GRANT UPDATE (settled_amount) ON ap_open_items TO afe_app;
--> statement-breakpoint
GRANT UPDATE (control_kind) ON gl_accounts TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON banks, bank_accounts, bank_account_signatories, supplier_payments, payment_allocations FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. Banks are never deleted; their company never changes.
CREATE FUNCTION treasury_bank_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank %: banks are never deleted; deactivate it instead', OLD.code USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.code <> OLD.code) THEN
    RAISE EXCEPTION 'bank %: the company and code cannot change', OLD.code USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER banks_guard BEFORE INSERT OR UPDATE OR DELETE ON banks FOR EACH ROW EXECUTE FUNCTION treasury_bank_guard();
--> statement-breakpoint

-- 4. Bank accounts (D-129): one GL posting account of the same company per bank account (unique index), an active reconcilable
-- asset account in the bank account's currency, not a control account of another kind. Only the name and status change; a closed
-- account stays closed. Never deleted.
CREATE FUNCTION treasury_bank_account_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acc record;
  bank record;
  base_currency text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank account %: bank accounts are never deleted; close it instead', OLD.code USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) - 'name' - 'status' IS DISTINCT FROM to_jsonb(OLD) - 'name' - 'status' THEN
      RAISE EXCEPTION 'bank account %: only its name and status can change', OLD.code USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.status = 'CLOSED' AND NEW.status <> 'CLOSED' THEN
      RAISE EXCEPTION 'bank account % is closed; it is not reopened', OLD.code USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT company_id, is_active INTO bank FROM banks WHERE id = NEW.bank_id;
  IF bank.company_id IS DISTINCT FROM NEW.company_id OR NOT bank.is_active THEN
    RAISE EXCEPTION 'a bank account is opened with an active bank of its company' USING ERRCODE = 'check_violation';
  END IF;
  SELECT company_id, account_class::text AS account_class, is_reconcilable, is_active, control_kind::text AS control_kind, currency INTO acc FROM gl_accounts WHERE id = NEW.gl_account_id;
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = NEW.company_id;
  IF acc.company_id IS DISTINCT FROM NEW.company_id OR acc.account_class <> 'ASSET' OR NOT acc.is_reconcilable OR NOT acc.is_active
     OR (acc.control_kind IS NOT NULL AND acc.control_kind <> 'BANK')
     OR EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = NEW.gl_account_id)
     OR coalesce(trim(acc.currency), base_currency) <> trim(NEW.currency) THEN
    RAISE EXCEPTION 'a bank account is linked to an active, reconcilable asset posting account of its company in its currency' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_accounts_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_accounts FOR EACH ROW EXECUTE FUNCTION treasury_bank_account_guard();
--> statement-breakpoint

-- 5. Control marker (replaces the 0013 rule): request handlers still never mark or unmark a control account, except that the GL
-- account of a bank account of the same company may be marked BANK once (D-129). It is never unmarked.
CREATE OR REPLACE FUNCTION p2p_control_kind_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous control_kind;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    previous := OLD.control_kind;
  END IF;
  IF current_user = 'afe_app' AND NEW.control_kind IS DISTINCT FROM previous THEN
    IF TG_OP = 'UPDATE' AND previous IS NULL AND NEW.control_kind::text = 'BANK'
       AND EXISTS (SELECT 1 FROM bank_accounts b WHERE b.gl_account_id = NEW.id AND b.company_id = NEW.company_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'account %: the control-account marker is set by configuration only', NEW.code USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 6. Signatories (D-131). Other people's memberships and names are not readable by request handlers (0003), so this one narrow
-- helper answers, for a company in the caller's scope only, the name of a user who is a member of it (NULL otherwise).
CREATE FUNCTION treasury_member_name(p_user uuid, p_company uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT u.full_name FROM users u JOIN memberships m ON m.user_id = u.id
      WHERE u.id = p_user AND m.company_id = p_company AND afe_company_in_scope(p_company) $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION treasury_member_name(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION treasury_member_name(uuid, uuid) TO afe_app;
--> statement-breakpoint
-- A signatory is a member of the company, on a bank account of the same company, added by someone else (check constraint).
-- Afterwards only deactivated or given an end date; a deactivated signatory is not reactivated. Never deleted.
CREATE FUNCTION treasury_signatory_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  account_company uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a signatory is never deleted; deactivate it instead' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) - 'is_active' - 'valid_to' IS DISTINCT FROM to_jsonb(OLD) - 'is_active' - 'valid_to' OR (NOT OLD.is_active AND NEW.is_active) THEN
      RAISE EXCEPTION 'a signatory is only deactivated or given an end date' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT company_id INTO account_company FROM bank_accounts WHERE id = NEW.bank_account_id;
  IF account_company IS DISTINCT FROM NEW.company_id OR (current_user = 'afe_app' AND treasury_member_name(NEW.user_id, NEW.company_id) IS NULL) THEN
    RAISE EXCEPTION 'a signatory is a member of the company, on a bank account of the same company' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_account_signatories_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_account_signatories FOR EACH ROW EXECUTE FUNCTION treasury_signatory_guard();
--> statement-breakpoint

-- 7. Supplier payments (D-132 to D-135): DRAFT -> SUBMITTED -> APPROVED -> POSTED -> REVERSED, rejection back to DRAFT, cancellation
-- before posting. The supplier, bank account, currency and amount never change (the lines are fixed when the payment is entered).
-- SUBMITTED needs a pending supplier_payment request for the amount; APPROVED that request approved by someone other than the
-- creator; POSTED the number, journal and a releaser who is neither the creator nor the approver and is an active signatory of the
-- bank account on the payment date within the signing limit. The lines in force always add up to the amount until the payment is
-- reversed or cancelled, when they are all released.
CREATE FUNCTION treasury_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bank record;
  sup record;
  req record;
  total numeric;
  changed text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supplier payment %: payments are never deleted; cancel or reverse it', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, status::text AS status, trim(currency) AS currency INTO bank FROM bank_accounts WHERE id = NEW.bank_account_id;
  SELECT company_id INTO sup FROM suppliers WHERE id = NEW.supplier_id;
  IF TG_OP = 'INSERT' THEN
    IF bank.company_id IS DISTINCT FROM NEW.company_id OR bank.status <> 'ACTIVE' OR bank.currency <> trim(NEW.currency) OR sup.company_id IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'a payment is made to a supplier of its company from an active bank account of the company in the account''s currency' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.number IS NOT NULL OR NEW.approval_request_id IS NOT NULL OR NEW.journal_id IS NOT NULL OR NEW.posted_by IS NOT NULL OR NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'a new payment is a draft with no number, approval or journal' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by OR NEW.supplier_id <> OLD.supplier_id
     OR NEW.bank_account_id <> OLD.bank_account_id OR NEW.currency <> OLD.currency OR NEW.amount <> OLD.amount THEN
    RAISE EXCEPTION 'supplier payment %: the company, supplier, bank account, currency, amount and creator cannot change', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'supplier payment % is %; it cannot change', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT ((OLD.status = NEW.status AND OLD.status = 'DRAFT')
       OR (OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'CANCELLED'))
       OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('APPROVED', 'DRAFT', 'CANCELLED'))
       OR (OLD.status = 'APPROVED' AND NEW.status IN ('POSTED', 'CANCELLED'))
       OR (OLD.status = 'POSTED' AND NEW.status = 'REVERSED')) THEN
    RAISE EXCEPTION 'supplier payment %: it cannot move from % to %', coalesce(OLD.number, 'draft'), lower(OLD.status::text), lower(NEW.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'DRAFT' THEN
    SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW))
     WHERE key NOT IN ('status', 'number', 'approval_request_id', 'journal_id', 'reversal_journal_id', 'approved_by', 'approved_by_label', 'posted_by', 'posted_by_label', 'posted_at', 'reversal_reason')
       AND value IS DISTINCT FROM to_jsonb(OLD)->key;
    IF changed IS NOT NULL THEN
      RAISE EXCEPTION 'supplier payment %: % change only on a draft', coalesce(OLD.number, 'draft'), changed USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF OLD.number IS NOT NULL AND NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'supplier payment %: its number cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.journal_id IS NOT NULL AND NEW.journal_id IS DISTINCT FROM OLD.journal_id THEN
    RAISE EXCEPTION 'supplier payment %: its journal cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO total FROM payment_allocations WHERE payment_id = NEW.id AND released_at IS NULL;
  IF NEW.status IN ('REVERSED', 'CANCELLED') THEN
    IF total <> 0 OR EXISTS (SELECT 1 FROM payment_allocations WHERE payment_id = NEW.id AND released_at IS NULL) THEN
      RAISE EXCEPTION 'supplier payment %: its lines are released before it is %', coalesce(NEW.number, 'draft'), lower(NEW.status::text) USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'REVERSED' AND NEW.reversal_journal_id IS NULL THEN
      RAISE EXCEPTION 'supplier payment % is reversed by a reversal journal', NEW.number USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IN ('SUBMITTED', 'APPROVED', 'POSTED') AND total <> NEW.amount THEN
    RAISE EXCEPTION 'supplier payment %: its lines must add up to its amount', coalesce(NEW.number, 'draft') USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IN ('SUBMITTED', 'APPROVED', 'POSTED') THEN
    SELECT document_type, document_id, status::text AS status, amount, decided_by INTO req FROM approval_requests WHERE id = NEW.approval_request_id;
    IF req.document_type IS DISTINCT FROM 'supplier_payment' OR req.document_id <> NEW.id::text OR req.amount <> NEW.amount THEN
      RAISE EXCEPTION 'supplier payment %: it needs its own approval request for %', coalesce(NEW.number, 'draft'), NEW.amount USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'SUBMITTED' AND req.status <> 'PENDING' THEN
      RAISE EXCEPTION 'a submitted payment waits for a pending approval request' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IN ('APPROVED', 'POSTED') AND (req.status <> 'APPROVED' OR req.decided_by = NEW.created_by OR NEW.approved_by IS DISTINCT FROM req.decided_by) THEN
      RAISE EXCEPTION 'supplier payment % is approved only by an approved request decided by someone other than its creator', coalesce(NEW.number, 'draft') USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF NEW.status = 'POSTED' AND OLD.status = 'APPROVED' THEN
    IF NEW.number IS NULL OR NEW.journal_id IS NULL OR NEW.posted_by IS NULL OR NEW.posted_by = NEW.created_by OR NEW.posted_by = NEW.approved_by THEN
      RAISE EXCEPTION 'supplier payment: released with its number and journal by someone who neither entered nor approved it' USING ERRCODE = 'restrict_violation';
    END IF;
    IF bank.status <> 'ACTIVE' OR NOT EXISTS (
      SELECT 1 FROM bank_account_signatories s
       WHERE s.bank_account_id = NEW.bank_account_id AND s.user_id = NEW.posted_by AND s.is_active
         AND s.valid_from <= NEW.payment_date AND (s.valid_to IS NULL OR s.valid_to >= NEW.payment_date) AND s.signing_limit >= NEW.amount) THEN
      RAISE EXCEPTION 'supplier payment %: released only from an active account by its signatory within the signing limit', NEW.number USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW.number IS NOT NULL AND OLD.number IS NULL THEN
    RAISE EXCEPTION 'a payment number is allocated only when the payment is released' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER supplier_payments_guard BEFORE INSERT OR UPDATE OR DELETE ON supplier_payments FOR EACH ROW EXECUTE FUNCTION treasury_payment_guard();
--> statement-breakpoint

-- 8. Payment lines (D-133): added only to a draft payment, for an open item of the same company, supplier and currency, with the
-- sign of the item; afterwards only released, once. Never edited or deleted.
CREATE FUNCTION treasury_payment_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pay record;
  item record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a payment line is never deleted; cancel or reverse its payment' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT status::text AS status, company_id, supplier_id, trim(currency) AS currency INTO pay FROM supplier_payments WHERE id = NEW.payment_id;
    SELECT status::text AS status, company_id, supplier_id, trim(currency) AS currency, amount INTO item FROM ap_open_items WHERE id = NEW.open_item_id;
    IF pay.status IS DISTINCT FROM 'DRAFT' OR item.status IS DISTINCT FROM 'OPEN' OR pay.company_id <> NEW.company_id OR item.company_id <> NEW.company_id
       OR pay.supplier_id <> item.supplier_id OR pay.currency <> item.currency OR sign(NEW.amount) <> sign(item.amount) THEN
      RAISE EXCEPTION 'a payment line settles an open item of the payment''s supplier and currency, with the item''s sign' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR to_jsonb(NEW) - 'released_at' IS DISTINCT FROM to_jsonb(OLD) - 'released_at' THEN
    RAISE EXCEPTION 'a payment line is only released, once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_allocations_guard BEFORE INSERT OR UPDATE OR DELETE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION treasury_payment_line_guard();
--> statement-breakpoint

-- 9. AP open items (replaces the 0013 rule): opened with nothing settled; the settled amount always equals the lines in force of
-- posted payments; an item is CLOSED exactly when fully settled (and reopens when a payment is reversed); REVERSED only from OPEN
-- with nothing settled; nothing else changes.
CREATE OR REPLACE FUNCTION p2p_open_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  settled numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.settled_amount <> 0 OR NEW.status <> 'OPEN' THEN
      RAISE EXCEPTION 'an AP open item is opened with nothing settled' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'REVERSED' OR to_jsonb(NEW) - 'status' - 'settled_amount' IS DISTINCT FROM to_jsonb(OLD) - 'status' - 'settled_amount' THEN
    RAISE EXCEPTION 'an AP open item changes only by payment or reversal' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT coalesce(sum(pa.amount), 0) INTO settled FROM payment_allocations pa JOIN supplier_payments sp ON sp.id = pa.payment_id
   WHERE pa.open_item_id = NEW.id AND pa.released_at IS NULL AND sp.status = 'POSTED';
  IF NEW.settled_amount <> settled THEN
    RAISE EXCEPTION 'an AP open item''s settled amount must equal the posted payment lines in force' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'REVERSED' AND (OLD.status <> 'OPEN' OR NEW.settled_amount <> 0) THEN
    RAISE EXCEPTION 'an AP open item is reversed only while open and unpaid' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status <> 'REVERSED' AND (NEW.status = 'CLOSED') <> (NEW.settled_amount = NEW.amount) THEN
    RAISE EXCEPTION 'an AP open item is closed exactly when it is fully settled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER ap_open_items_guard ON ap_open_items;
--> statement-breakpoint
CREATE TRIGGER ap_open_items_guard BEFORE INSERT OR UPDATE ON ap_open_items FOR EACH ROW EXECUTE FUNCTION p2p_open_item_guard();
--> statement-breakpoint

-- 10. Control lines (replaces the 0035 rule): supplier payments (PAYMENT vouchers) may debit AP control; the GL account of a bank
-- account takes only PAYMENT and RECEIPT vouchers and reversals (D-129), so a manual journal can no longer post to it.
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
  IF entry.reversal_of IS NOT NULL OR (acc.control_kind::text = 'AP' AND entry.voucher_type IN ('AP_INVOICE', 'PAYMENT'))
     OR (acc.control_kind::text = 'GRIR' AND entry.voucher_type IN ('GOODS_RECEIPT', 'AP_INVOICE'))
     OR (acc.control_kind::text = 'AR' AND entry.voucher_type IN ('AR_INVOICE', 'RECEIPT'))
     OR (acc.control_kind::text = 'BANK' AND entry.voucher_type IN ('PAYMENT', 'RECEIPT')) THEN
    RETURN NEW;
  END IF;
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = acc.company_id;
  IF acc.control_kind::text IN ('AP', 'AR') AND entry.voucher_type = 'FX_REVALUATION' AND entry.reference LIKE 'FXR-%'
     AND acc.currency IS NOT NULL AND trim(acc.currency) <> base_currency AND trim(NEW.currency) = base_currency THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'account is a % control account and is posted only from its sub-ledger', acc.control_kind USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint

-- 11. Customer receipts (replaces the 0025 rule, D-137): received into an active, reconcilable asset account of the company that is
-- either no control account (cash, for example petty cash) or the BANK account of an active bank account of the company.
CREATE OR REPLACE FUNCTION o2c_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
  SELECT company_id, account_class::text AS account_class, is_reconcilable, is_active, control_kind::text AS control_kind INTO acc FROM gl_accounts WHERE id = NEW.bank_account_id;
  IF acc.company_id IS DISTINCT FROM NEW.company_id OR acc.account_class <> 'ASSET' OR NOT acc.is_reconcilable OR NOT acc.is_active
     OR (acc.control_kind IS NOT NULL AND NOT (acc.control_kind = 'BANK' AND EXISTS (SELECT 1 FROM bank_accounts b WHERE b.gl_account_id = NEW.bank_account_id AND b.company_id = NEW.company_id AND b.status = 'ACTIVE'))) THEN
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
