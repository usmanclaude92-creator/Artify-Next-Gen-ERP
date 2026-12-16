-- Plan T-19c (docs/adr/0008-t19-banking-treasury-plan.md section 21, defaults D-148 to D-157): row-level security, grants and
-- integrity rules for supplier bank details, payment runs, cheque books, the cheque register and payment files, and the payment
-- method and verified bank details of supplier payments. Same model as 0037 and 0039. Not applied to any hosted database.
ALTER TABLE supplier_bank_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE cheque_books ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE issued_cheques ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_files ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 1. Policies: the active company's rows only. Nothing is deleted by request handlers.
--> statement-breakpoint
CREATE POLICY supplier_bank_accounts_read ON supplier_bank_accounts FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY supplier_bank_accounts_insert ON supplier_bank_accounts FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND updated_by = afe_user_id() AND verified_by IS NULL);
--> statement-breakpoint
CREATE POLICY supplier_bank_accounts_update ON supplier_bank_accounts FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY payment_runs_read ON payment_runs FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY payment_runs_insert ON payment_runs FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY payment_runs_update ON payment_runs FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY cheque_books_read ON cheque_books FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY cheque_books_insert ON cheque_books FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'ACTIVE');
--> statement-breakpoint
CREATE POLICY cheque_books_update ON cheque_books FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY issued_cheques_read ON issued_cheques FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY issued_cheques_insert ON issued_cheques FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY issued_cheques_update ON issued_cheques FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY payment_files_read ON payment_files FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY payment_files_insert ON payment_files FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND generated_by = afe_user_id());
--> statement-breakpoint
-- 2. Grants: payment files are insert-only; the rest change only in the columns their workflow needs.
GRANT SELECT, INSERT ON supplier_bank_accounts, payment_runs, cheque_books, issued_cheques, payment_files TO afe_app;
--> statement-breakpoint
GRANT UPDATE (bank_name, swift_code, account_number, iban, currency, beneficiary_name, is_active, updated_by, updated_by_label, updated_at, verified_by, verified_by_label, verified_at) ON supplier_bank_accounts TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, approved_by, approved_by_label, approved_total, released_by, released_by_label, released_at, cancel_reason) ON payment_runs TO afe_app;
--> statement-breakpoint
GRANT UPDATE (next_number, status) ON cheque_books TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, void_reason, voided_by, voided_by_label, voided_at) ON issued_cheques TO afe_app;
--> statement-breakpoint
GRANT UPDATE (bank_details_verified_at) ON supplier_payments TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON supplier_bank_accounts, payment_runs, cheque_books, issued_cheques, payment_files FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
-- 3. Supplier bank details (D-153): never deleted; the supplier and company never change; a new or changed set of details is
-- unverified; verification is by someone other than the last person who entered or changed them, of details that are unchanged.
CREATE FUNCTION treasury_supplier_bank_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  sup record;
  details_changed boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supplier bank details are never deleted; deactivate them' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT company_id INTO sup FROM suppliers WHERE id = NEW.supplier_id;
    IF sup.company_id IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'supplier bank details belong to a supplier of their company' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.verified_by IS NOT NULL OR NEW.verified_at IS NOT NULL OR NEW.updated_by IS DISTINCT FROM NEW.created_by THEN
      RAISE EXCEPTION 'new supplier bank details are unverified until someone else verifies them (default D-153)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.supplier_id <> OLD.supplier_id OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'supplier bank details: the company, supplier and creator cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  details_changed := NEW.bank_name <> OLD.bank_name OR NEW.swift_code <> OLD.swift_code OR NEW.account_number <> OLD.account_number
    OR NEW.iban <> OLD.iban OR NEW.currency <> OLD.currency OR NEW.beneficiary_name <> OLD.beneficiary_name;
  IF details_changed THEN
    IF NEW.verified_by IS NOT NULL OR NEW.verified_at IS NOT NULL OR NEW.updated_at <= OLD.updated_at THEN
      RAISE EXCEPTION 'changed supplier bank details are unverified until someone else verifies them (default D-153)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.verified_by IS DISTINCT FROM OLD.verified_by OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
    IF OLD.verified_at IS NOT NULL OR NEW.verified_by IS NULL OR NEW.verified_at IS NULL OR NOT NEW.is_active THEN
      RAISE EXCEPTION 'supplier bank details are verified once per change, while active' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.verified_by = NEW.updated_by OR NEW.updated_by IS DISTINCT FROM OLD.updated_by THEN
      RAISE EXCEPTION 'supplier bank details are verified by someone other than who entered or changed them (default D-153)' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER supplier_bank_accounts_guard BEFORE INSERT OR UPDATE OR DELETE ON supplier_bank_accounts FOR EACH ROW EXECUTE FUNCTION treasury_supplier_bank_guard();
--> statement-breakpoint
-- 4. Supplier payments: the exclusion list of the T-19a guard now includes bank_details_verified_at, set at approval.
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
     WHERE key NOT IN ('status', 'number', 'approval_request_id', 'journal_id', 'reversal_journal_id', 'approved_by', 'approved_by_label', 'posted_by', 'posted_by_label', 'posted_at', 'reversal_reason', 'bank_details_verified_at')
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
-- 5. Method, run and bank details of a payment (D-148, D-151, D-153). A payment built by a run shares its bank account, date,
-- method and creator and joins it only while the run is a draft. A transfer names an active, verified bank account of its supplier
-- in its currency; approval records when the details were verified, and release needs them still verified at that moment.
CREATE FUNCTION treasury_payment_method_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run record;
  sba record;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.run_id IS NOT NULL THEN
    SELECT company_id, bank_account_id, payment_date, method::text AS method, status::text AS status, created_by INTO run FROM payment_runs WHERE id = NEW.run_id;
    IF run.company_id IS DISTINCT FROM NEW.company_id OR run.bank_account_id <> NEW.bank_account_id OR run.payment_date <> NEW.payment_date
       OR run.method <> NEW.method::text OR run.status <> 'DRAFT' OR run.created_by <> NEW.created_by THEN
      RAISE EXCEPTION 'a payment joins a draft run of its company with the run''s bank account, date, method and creator' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.method = 'CHEQUE' THEN
    IF NEW.supplier_bank_account_id IS NOT NULL OR NEW.bank_details_verified_at IS NOT NULL THEN
      RAISE EXCEPTION 'a cheque payment names no supplier bank account' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IN ('REVERSED', 'CANCELLED') THEN
    RETURN NEW;
  END IF;
  SELECT company_id, supplier_id, trim(currency) AS currency, is_active, verified_at INTO sba FROM supplier_bank_accounts WHERE id = NEW.supplier_bank_account_id;
  IF NEW.supplier_bank_account_id IS NULL OR sba.company_id IS DISTINCT FROM NEW.company_id OR sba.supplier_id <> NEW.supplier_id OR sba.currency <> trim(NEW.currency) THEN
    RAISE EXCEPTION 'a transfer names a bank account of its supplier in its currency (default D-153)' USING ERRCODE = 'check_violation';
  END IF;
  IF (TG_OP = 'INSERT' OR (NEW.status = 'SUBMITTED' AND OLD.status = 'DRAFT')) AND (NOT sba.is_active OR sba.verified_at IS NULL) THEN
    RAISE EXCEPTION 'a transfer is made only to active supplier bank details verified by a second person (default D-153)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IN ('DRAFT', 'SUBMITTED') THEN
    IF NEW.bank_details_verified_at IS NOT NULL THEN
      RAISE EXCEPTION 'the verified bank details are recorded at approval' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IN ('APPROVED', 'POSTED') THEN
    IF NOT sba.is_active OR sba.verified_at IS NULL OR NEW.bank_details_verified_at IS DISTINCT FROM sba.verified_at THEN
      RAISE EXCEPTION 'supplier payment %: the supplier bank details changed or are no longer verified since approval (default D-153)', coalesce(NEW.number, 'draft') USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER supplier_payments_method_guard BEFORE INSERT OR UPDATE ON supplier_payments FOR EACH ROW EXECUTE FUNCTION treasury_payment_method_guard();
--> statement-breakpoint
-- 6. At commit: a released cheque payment has exactly one issued cheque for its amount; a reversed one has none left issued.
CREATE FUNCTION treasury_payment_cheque_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  issued int;
BEGIN
  SELECT count(*) INTO issued FROM issued_cheques WHERE payment_id = NEW.id AND status = 'ISSUED' AND amount = NEW.amount;
  IF NEW.method = 'CHEQUE' AND NEW.status = 'POSTED' AND issued <> 1 THEN
    RAISE EXCEPTION 'supplier payment %: a released cheque payment has its cheque issued from the account''s cheque book (default D-152)', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'POSTED' AND EXISTS (SELECT 1 FROM issued_cheques WHERE payment_id = NEW.id AND status = 'ISSUED') THEN
    RAISE EXCEPTION 'supplier payment %: its cheque is voided when it is reversed (default D-152)', coalesce(NEW.number, 'draft') USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER supplier_payments_cheque_check AFTER INSERT OR UPDATE ON supplier_payments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION treasury_payment_cheque_check();
--> statement-breakpoint
-- 7. Payment runs (D-148 to D-150): DRAFT -> SUBMITTED -> APPROVED -> RELEASED, back to DRAFT on rejection or withdrawal, back to
-- SUBMITTED when a payment is taken out of an approved run, CANCELLED before release. Approval by someone other than the creator
-- for the total of its payments; release by an active signatory of the account who is neither, within the signing limit on the
-- total, once every payment left in the run is released. RELEASED and CANCELLED are final. Never deleted.
CREATE FUNCTION treasury_payment_run_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bank record;
  open_total numeric;
  open_count int;
  posted_total numeric;
  unposted int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment run %: runs are never deleted; cancel it', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, status::text AS status, trim(currency) AS currency INTO bank FROM bank_accounts WHERE id = NEW.bank_account_id;
  IF TG_OP = 'INSERT' THEN
    IF bank.company_id IS DISTINCT FROM NEW.company_id OR bank.status <> 'ACTIVE' OR bank.currency <> trim(NEW.currency) THEN
      RAISE EXCEPTION 'a payment run pays from an active bank account of its company in the account''s currency' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'DRAFT' OR NEW.approved_by IS NOT NULL OR NEW.released_by IS NOT NULL OR NEW.approved_total IS NOT NULL THEN
      RAISE EXCEPTION 'a new payment run is a draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.bank_account_id <> OLD.bank_account_id
     OR NEW.payment_date <> OLD.payment_date OR NEW.pay_by <> OLD.pay_by OR NEW.method <> OLD.method OR NEW.currency <> OLD.currency OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'payment run %: its number, account, dates, method, currency and creator cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('RELEASED', 'CANCELLED') THEN
    RAISE EXCEPTION 'payment run % is %; it cannot change', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT ((OLD.status = 'DRAFT' AND NEW.status IN ('DRAFT', 'SUBMITTED', 'CANCELLED'))
       OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('SUBMITTED', 'APPROVED', 'DRAFT', 'CANCELLED'))
       OR (OLD.status = 'APPROVED' AND NEW.status IN ('RELEASED', 'SUBMITTED', 'CANCELLED'))) THEN
    RAISE EXCEPTION 'payment run %: it cannot move from % to %', OLD.number, lower(OLD.status::text), lower(NEW.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT coalesce(sum(amount), 0), count(*) INTO open_total, open_count FROM supplier_payments WHERE run_id = NEW.id AND status NOT IN ('CANCELLED', 'REVERSED');
  IF NEW.status = 'CANCELLED' THEN
    IF length(trim(coalesce(NEW.cancel_reason, ''))) = 0 OR open_count > 0 THEN
      RAISE EXCEPTION 'payment run %: cancelled with a reason once its payments are cancelled', NEW.number USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IN ('DRAFT', 'SUBMITTED') AND (NEW.approved_by IS NOT NULL OR NEW.approved_total IS NOT NULL) THEN
    RAISE EXCEPTION 'payment run %: it is approved only once all its payments are', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IN ('SUBMITTED', 'APPROVED') AND open_count = 0 THEN
    RAISE EXCEPTION 'payment run % has no payments left; cancel it', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'APPROVED' THEN
    IF NEW.approved_by IS NULL OR NEW.approved_by = NEW.created_by OR NEW.approved_total IS DISTINCT FROM open_total THEN
      RAISE EXCEPTION 'payment run %: approved by someone other than its creator for the total of its payments (default D-149)', NEW.number USING ERRCODE = 'restrict_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM supplier_payments WHERE run_id = NEW.id AND status NOT IN ('APPROVED', 'CANCELLED')) THEN
      RAISE EXCEPTION 'payment run %: every payment left in it is approved first', NEW.number USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status = 'RELEASED' THEN
    SELECT coalesce(sum(amount), 0) INTO posted_total FROM supplier_payments WHERE run_id = NEW.id AND status = 'POSTED';
    SELECT count(*) INTO unposted FROM supplier_payments WHERE run_id = NEW.id AND status NOT IN ('POSTED', 'CANCELLED');
    IF unposted > 0 OR posted_total <> OLD.approved_total OR NEW.approved_total <> OLD.approved_total THEN
      RAISE EXCEPTION 'payment run %: released once every payment left in it is released for the approved total', NEW.number USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.released_by IS NULL OR NEW.released_at IS NULL OR NEW.released_by = NEW.created_by OR NEW.released_by = NEW.approved_by THEN
      RAISE EXCEPTION 'payment run %: released by someone who neither built nor approved it (default D-149)', NEW.number USING ERRCODE = 'restrict_violation';
    END IF;
    IF bank.status <> 'ACTIVE' OR NOT EXISTS (
      SELECT 1 FROM bank_account_signatories s
       WHERE s.bank_account_id = NEW.bank_account_id AND s.user_id = NEW.released_by AND s.is_active
         AND s.valid_from <= NEW.payment_date AND (s.valid_to IS NULL OR s.valid_to >= NEW.payment_date) AND s.signing_limit >= posted_total) THEN
      RAISE EXCEPTION 'payment run %: released by a signatory of the account within the signing limit on the run total (default D-149)', NEW.number USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW.released_by IS NOT NULL OR NEW.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'payment run %: only a released run has a releaser', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_runs_guard BEFORE INSERT OR UPDATE OR DELETE ON payment_runs FOR EACH ROW EXECUTE FUNCTION treasury_payment_run_guard();
--> statement-breakpoint
-- 8. Cheque books (D-152): on an active account of the company, ranges never overlapping on the account; the next number only
-- moves on by one once that cheque is in the register; EXHAUSTED once every leaf is used, and final. Never deleted.
CREATE FUNCTION treasury_cheque_book_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bank record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'cheque books are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT company_id, status::text AS status INTO bank FROM bank_accounts WHERE id = NEW.bank_account_id;
    IF bank.company_id IS DISTINCT FROM NEW.company_id OR bank.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'a cheque book belongs to an active bank account of its company' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.next_number <> NEW.first_number OR NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'a new cheque book starts at its first number' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM cheque_books b WHERE b.bank_account_id = NEW.bank_account_id AND b.first_number <= NEW.last_number AND b.last_number >= NEW.first_number) THEN
      RAISE EXCEPTION 'cheque numbers % to % overlap another cheque book of the account', NEW.first_number, NEW.last_number USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.bank_account_id <> OLD.bank_account_id
     OR NEW.first_number <> OLD.first_number OR NEW.last_number <> OLD.last_number OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'a cheque book''s account and range cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'EXHAUSTED' THEN
    RAISE EXCEPTION 'an exhausted cheque book cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.next_number <> OLD.next_number THEN
    IF NEW.next_number <> OLD.next_number + 1 OR NOT EXISTS (SELECT 1 FROM issued_cheques c WHERE c.cheque_book_id = NEW.id AND c.cheque_number = OLD.next_number) THEN
      RAISE EXCEPTION 'cheque numbers are used in order without gaps (default D-152)' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF (NEW.status = 'EXHAUSTED') <> (NEW.next_number > NEW.last_number) THEN
    RAISE EXCEPTION 'a cheque book is exhausted exactly when its last leaf is used' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER cheque_books_guard BEFORE INSERT OR UPDATE OR DELETE ON cheque_books FOR EACH ROW EXECUTE FUNCTION treasury_cheque_book_guard();
--> statement-breakpoint
-- 9. The cheque register (D-152): each leaf is the next number of the account's active book. An issued cheque pays one released
-- cheque payment of the same account for its amount; a spoiled leaf is entered VOID with a reason and no payment. Afterwards an
-- issued cheque only becomes VOID, with a reason, once its payment is reversed. Never deleted.
CREATE FUNCTION treasury_cheque_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  book record;
  pay record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'cheque %: the register is never deleted from', OLD.cheque_number USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT company_id, bank_account_id, next_number, status::text AS status INTO book FROM cheque_books WHERE id = NEW.cheque_book_id;
    IF book.company_id IS DISTINCT FROM NEW.company_id OR book.bank_account_id <> NEW.bank_account_id OR book.status <> 'ACTIVE' OR book.next_number <> NEW.cheque_number THEN
      RAISE EXCEPTION 'cheque %: each leaf is the next number of the account''s active cheque book (default D-152)', NEW.cheque_number USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.voided_by IS NOT NULL OR NEW.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a cheque is entered issued, or void as a spoiled leaf' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'VOID' THEN
      IF NEW.payment_id IS NOT NULL OR NEW.amount IS NOT NULL THEN
        RAISE EXCEPTION 'a spoiled leaf pays nothing' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END IF;
    SELECT company_id, bank_account_id, method::text AS method, status::text AS status, amount INTO pay FROM supplier_payments WHERE id = NEW.payment_id;
    IF pay.company_id IS DISTINCT FROM NEW.company_id OR pay.bank_account_id <> NEW.bank_account_id OR pay.method <> 'CHEQUE' OR pay.status <> 'POSTED'
       OR NEW.amount IS DISTINCT FROM pay.amount OR length(trim(NEW.payee)) = 0 THEN
      RAISE EXCEPTION 'cheque %: issued for a released cheque payment of the same account, for its amount, to its payee', NEW.cheque_number USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.bank_account_id <> OLD.bank_account_id OR NEW.cheque_book_id <> OLD.cheque_book_id
     OR NEW.cheque_number <> OLD.cheque_number OR NEW.payment_id IS DISTINCT FROM OLD.payment_id OR NEW.payee <> OLD.payee
     OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.cheque_date <> OLD.cheque_date OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'cheque %: only its status changes', OLD.cheque_number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'VOID' THEN
    RAISE EXCEPTION 'cheque % is void; it never returns', OLD.cheque_number USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'VOID' THEN
    SELECT status::text AS status INTO pay FROM supplier_payments WHERE id = OLD.payment_id;
    IF pay.status <> 'REVERSED' OR NEW.voided_by IS NULL OR NEW.voided_at IS NULL THEN
      RAISE EXCEPTION 'cheque %: an issued cheque is voided only by reversing its payment (default D-152)', OLD.cheque_number USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER issued_cheques_guard BEFORE INSERT OR UPDATE OR DELETE ON issued_cheques FOR EACH ROW EXECUTE FUNCTION treasury_cheque_guard();
--> statement-breakpoint
-- 10. Payment files (D-154): insert-only; only for a released transfer run of the company, numbered in order, a repeat marked
-- duplicate with a reason, and counting exactly the run's released payments.
CREATE FUNCTION treasury_payment_file_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run record;
  posted_total numeric;
  posted_count int;
  previous int;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'payment files are a record of what was downloaded; they never change' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, status::text AS status, method::text AS method INTO run FROM payment_runs WHERE id = NEW.run_id;
  IF run.company_id IS DISTINCT FROM NEW.company_id OR run.status <> 'RELEASED' OR run.method <> 'TRANSFER' THEN
    RAISE EXCEPTION 'a payment file is made only for a released transfer run of its company (default D-154)' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO previous FROM payment_files WHERE run_id = NEW.run_id;
  IF NEW.sequence <> previous + 1 OR NEW.is_duplicate <> (previous > 0) THEN
    RAISE EXCEPTION 'a repeat download of a run''s payment file is marked as a duplicate with a reason (default D-154)' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(amount), 0), count(*) INTO posted_total, posted_count FROM supplier_payments WHERE run_id = NEW.run_id AND status = 'POSTED';
  IF NEW.payment_count <> posted_count OR NEW.total <> posted_total OR posted_count = 0 THEN
    RAISE EXCEPTION 'a payment file holds exactly the run''s released payments' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_files_guard BEFORE INSERT OR UPDATE OR DELETE ON payment_files FOR EACH ROW EXECUTE FUNCTION treasury_payment_file_guard();
