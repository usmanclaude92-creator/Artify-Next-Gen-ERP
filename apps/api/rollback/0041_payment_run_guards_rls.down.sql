-- ROLLBACK for migration 0041_payment_run_guards_rls (plan T-19c): removes the row-level security, grants and guards of payment
-- runs, supplier bank details, cheque books, the cheque register and payment files, and puts back the T-19a payment guard. Run by
-- hand, before the 0039 down script, with the owner's approval; the tables and their rows stay (see 0040's down script).
DROP TRIGGER IF EXISTS payment_files_guard ON payment_files;
DROP FUNCTION IF EXISTS treasury_payment_file_guard();
DROP TRIGGER IF EXISTS issued_cheques_guard ON issued_cheques;
DROP FUNCTION IF EXISTS treasury_cheque_guard();
DROP TRIGGER IF EXISTS cheque_books_guard ON cheque_books;
DROP FUNCTION IF EXISTS treasury_cheque_book_guard();
DROP TRIGGER IF EXISTS payment_runs_guard ON payment_runs;
DROP FUNCTION IF EXISTS treasury_payment_run_guard();
DROP TRIGGER IF EXISTS supplier_payments_cheque_check ON supplier_payments;
DROP FUNCTION IF EXISTS treasury_payment_cheque_check();
DROP TRIGGER IF EXISTS supplier_payments_method_guard ON supplier_payments;
DROP FUNCTION IF EXISTS treasury_payment_method_guard();
DROP TRIGGER IF EXISTS supplier_bank_accounts_guard ON supplier_bank_accounts;
DROP FUNCTION IF EXISTS treasury_supplier_bank_guard();
-- The T-19a payment guard as 0037 made it (bank_details_verified_at no longer changes after a draft).
CREATE OR REPLACE FUNCTION treasury_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
DROP POLICY IF EXISTS supplier_bank_accounts_read ON supplier_bank_accounts;
DROP POLICY IF EXISTS supplier_bank_accounts_insert ON supplier_bank_accounts;
DROP POLICY IF EXISTS supplier_bank_accounts_update ON supplier_bank_accounts;
DROP POLICY IF EXISTS payment_runs_read ON payment_runs;
DROP POLICY IF EXISTS payment_runs_insert ON payment_runs;
DROP POLICY IF EXISTS payment_runs_update ON payment_runs;
DROP POLICY IF EXISTS cheque_books_read ON cheque_books;
DROP POLICY IF EXISTS cheque_books_insert ON cheque_books;
DROP POLICY IF EXISTS cheque_books_update ON cheque_books;
DROP POLICY IF EXISTS issued_cheques_read ON issued_cheques;
DROP POLICY IF EXISTS issued_cheques_insert ON issued_cheques;
DROP POLICY IF EXISTS issued_cheques_update ON issued_cheques;
DROP POLICY IF EXISTS payment_files_read ON payment_files;
DROP POLICY IF EXISTS payment_files_insert ON payment_files;
REVOKE UPDATE (bank_details_verified_at) ON supplier_payments FROM afe_app;
REVOKE ALL ON supplier_bank_accounts, payment_runs, cheque_books, issued_cheques, payment_files FROM afe_app;
ALTER TABLE supplier_bank_accounts DISABLE ROW LEVEL SECURITY;
ALTER TABLE payment_runs DISABLE ROW LEVEL SECURITY;
ALTER TABLE cheque_books DISABLE ROW LEVEL SECURITY;
ALTER TABLE issued_cheques DISABLE ROW LEVEL SECURITY;
ALTER TABLE payment_files DISABLE ROW LEVEL SECURITY;
