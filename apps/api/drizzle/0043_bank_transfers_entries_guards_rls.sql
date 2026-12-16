-- Plan T-19d (docs/adr/0008-t19-banking-treasury-plan.md section 23, defaults D-158 to D-167): row-level security, grants and
-- integrity rules for treasury settings, transfers between own accounts, bank entries (charges, interest, other receipts) and cash
-- accounts. Same model as 0037, 0039 and 0041. Not applied to any hosted database.
ALTER TABLE treasury_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_transfers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_entry_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 1. Policies: the active company's rows only. Nothing is deleted by request handlers.
CREATE POLICY treasury_settings_read ON treasury_settings FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY treasury_settings_insert ON treasury_settings FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND updated_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY treasury_settings_update ON treasury_settings FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND updated_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY bank_transfers_read ON bank_transfers FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_transfers_insert ON bank_transfers FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY bank_transfers_update ON bank_transfers FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_entries_read ON bank_entries FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_entries_insert ON bank_entries FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY bank_entries_update ON bank_entries FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_entry_lines_read ON bank_entry_lines FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_entry_lines_insert ON bank_entry_lines FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
-- 2. Grants: entry lines are insert-only; the rest change only in the columns their workflow needs.
GRANT SELECT, INSERT ON treasury_settings, bank_transfers, bank_entries, bank_entry_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (charges_account_id, interest_account_id, updated_by, updated_by_label, updated_at) ON treasury_settings TO afe_app;
--> statement-breakpoint
GRANT UPDATE (transfer_date, reference, notes, status, number, approval_request_id, journal_id, reversal_journal_id, approved_by, approved_by_label, posted_by, posted_by_label, posted_at, reason) ON bank_transfers TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, number, journal_id, reversal_journal_id, posted_by, posted_by_label, posted_at, reason) ON bank_entries TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON treasury_settings, bank_transfers, bank_entries, bank_entry_lines FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
-- 3. Treasury settings (D-158): the charges and interest accounts are active posting accounts of the company that are no control
-- account. Never deleted.
CREATE FUNCTION treasury_settings_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'treasury settings are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id) THEN
    RAISE EXCEPTION 'treasury settings stay with their company' USING ERRCODE = 'restrict_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM gl_accounts a
     WHERE a.id IN (NEW.charges_account_id, NEW.interest_account_id)
       AND (a.company_id <> NEW.company_id OR NOT a.is_active OR a.control_kind IS NOT NULL OR EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = a.id))) THEN
    RAISE EXCEPTION 'the charges and interest accounts are active posting accounts of the company that are no control account (default D-158)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER treasury_settings_guard BEFORE INSERT OR UPDATE OR DELETE ON treasury_settings FOR EACH ROW EXECUTE FUNCTION treasury_settings_guard();
--> statement-breakpoint
-- 4. Transfers between own accounts (D-159): two different active bank or cash accounts of the company in the transfer's currency;
-- approved by an approved 'bank_transfer' request decided by someone other than the creator; released (POSTED) with its number and
-- journal by a third person who is an active signatory of the SOURCE account within limit on the transfer date. Never deleted.
CREATE FUNCTION treasury_transfer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  src record;
  dst record;
  req record;
  changed text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank transfer %: transfers are never deleted; cancel or reverse it', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, status::text AS status, trim(currency) AS currency INTO src FROM bank_accounts WHERE id = NEW.from_account_id;
  SELECT company_id, status::text AS status, trim(currency) AS currency INTO dst FROM bank_accounts WHERE id = NEW.to_account_id;
  IF TG_OP = 'INSERT' THEN
    IF src.company_id IS DISTINCT FROM NEW.company_id OR dst.company_id IS DISTINCT FROM NEW.company_id OR src.status <> 'ACTIVE' OR dst.status <> 'ACTIVE'
       OR src.currency <> trim(NEW.currency) OR dst.currency <> trim(NEW.currency) THEN
      RAISE EXCEPTION 'a transfer is between two active accounts of its company in its currency (default D-159)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.number IS NOT NULL OR NEW.approval_request_id IS NOT NULL OR NEW.journal_id IS NOT NULL OR NEW.posted_by IS NOT NULL OR NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'a new transfer is a draft with no number, approval or journal' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by OR NEW.from_account_id <> OLD.from_account_id
     OR NEW.to_account_id <> OLD.to_account_id OR NEW.currency <> OLD.currency OR NEW.amount <> OLD.amount THEN
    RAISE EXCEPTION 'bank transfer %: the company, accounts, currency, amount and creator cannot change', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'bank transfer % is %; it cannot change', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT ((OLD.status = NEW.status AND OLD.status = 'DRAFT')
       OR (OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'CANCELLED'))
       OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('APPROVED', 'DRAFT', 'CANCELLED'))
       OR (OLD.status = 'APPROVED' AND NEW.status IN ('POSTED', 'CANCELLED'))
       OR (OLD.status = 'POSTED' AND NEW.status = 'REVERSED')) THEN
    RAISE EXCEPTION 'bank transfer %: it cannot move from % to %', coalesce(OLD.number, 'draft'), lower(OLD.status::text), lower(NEW.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'DRAFT' THEN
    SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW))
     WHERE key NOT IN ('status', 'number', 'approval_request_id', 'journal_id', 'reversal_journal_id', 'approved_by', 'approved_by_label', 'posted_by', 'posted_by_label', 'posted_at', 'reason')
       AND value IS DISTINCT FROM to_jsonb(OLD)->key;
    IF changed IS NOT NULL THEN
      RAISE EXCEPTION 'bank transfer %: % change only on a draft', coalesce(OLD.number, 'draft'), changed USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF OLD.number IS NOT NULL AND NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'bank transfer %: its number cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.journal_id IS NOT NULL AND NEW.journal_id IS DISTINCT FROM OLD.journal_id THEN
    RAISE EXCEPTION 'bank transfer %: its journal cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'REVERSED' THEN
    IF NEW.reversal_journal_id IS NULL THEN
      RAISE EXCEPTION 'bank transfer % is reversed by a reversal journal', NEW.number USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'CANCELLED' THEN
    RETURN NEW;
  END IF;
  IF NEW.status IN ('SUBMITTED', 'APPROVED', 'POSTED') THEN
    SELECT document_type, document_id, status::text AS status, amount, decided_by INTO req FROM approval_requests WHERE id = NEW.approval_request_id;
    IF req.document_type IS DISTINCT FROM 'bank_transfer' OR req.document_id <> NEW.id::text OR req.amount <> NEW.amount THEN
      RAISE EXCEPTION 'bank transfer %: it needs its own approval request for %', coalesce(NEW.number, 'draft'), NEW.amount USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'SUBMITTED' AND req.status <> 'PENDING' THEN
      RAISE EXCEPTION 'a submitted transfer waits for a pending approval request' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IN ('APPROVED', 'POSTED') AND (req.status <> 'APPROVED' OR req.decided_by = NEW.created_by OR NEW.approved_by IS DISTINCT FROM req.decided_by) THEN
      RAISE EXCEPTION 'bank transfer % is approved only by an approved request decided by someone other than its creator', coalesce(NEW.number, 'draft') USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF NEW.status = 'POSTED' AND OLD.status = 'APPROVED' THEN
    IF NEW.number IS NULL OR NEW.journal_id IS NULL OR NEW.posted_by IS NULL OR NEW.posted_by = NEW.created_by OR NEW.posted_by = NEW.approved_by THEN
      RAISE EXCEPTION 'bank transfer: released with its number and journal by someone who neither entered nor approved it (default D-159)' USING ERRCODE = 'restrict_violation';
    END IF;
    IF src.status <> 'ACTIVE' OR dst.status <> 'ACTIVE' OR NOT EXISTS (
      SELECT 1 FROM bank_account_signatories s
       WHERE s.bank_account_id = NEW.from_account_id AND s.user_id = NEW.posted_by AND s.is_active
         AND s.valid_from <= NEW.transfer_date AND (s.valid_to IS NULL OR s.valid_to >= NEW.transfer_date) AND s.signing_limit >= NEW.amount) THEN
      RAISE EXCEPTION 'bank transfer %: released only between active accounts by a signatory of the source account within the signing limit (default D-159)', NEW.number USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW.number IS NOT NULL AND OLD.number IS NULL THEN
    RAISE EXCEPTION 'a transfer number is allocated only when the transfer is released' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_transfers_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_transfers FOR EACH ROW EXECUTE FUNCTION treasury_transfer_guard();
--> statement-breakpoint
-- 5. Bank entries (D-160 to D-162): on an active account of the company in its currency; one made from a statement line is of that
-- line's account, sign (charges are money out, interest and other receipts money in) and amount, and the line is matched when the
-- entry posts. Posted once, with its number and journal, by someone other than its creator, with lines that add up to it and, for
-- charges and interest, on the accounts in the treasury settings. Reversed by a reversal journal; never deleted.
CREATE FUNCTION treasury_bank_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acct record;
  line record;
  settings record;
  net_total numeric;
  vat_total numeric;
  changed text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank entry %: entries are never deleted; cancel or reverse it', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, status::text AS status, trim(currency) AS currency INTO acct FROM bank_accounts WHERE id = NEW.bank_account_id;
  IF TG_OP = 'INSERT' THEN
    IF acct.company_id IS DISTINCT FROM NEW.company_id OR acct.status <> 'ACTIVE' OR acct.currency <> trim(NEW.currency) THEN
      RAISE EXCEPTION 'a bank entry is made on an active account of its company in the account''s currency' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.number IS NOT NULL OR NEW.journal_id IS NOT NULL OR NEW.posted_by IS NOT NULL THEN
      RAISE EXCEPTION 'a new bank entry is a draft with no number or journal' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.statement_line_id IS NOT NULL THEN
      SELECT company_id, bank_account_id, amount INTO line FROM bank_statement_lines WHERE id = NEW.statement_line_id;
      IF line.company_id IS DISTINCT FROM NEW.company_id OR line.bank_account_id <> NEW.bank_account_id
         OR (NEW.kind = 'CHARGE' AND line.amount <> -NEW.amount) OR (NEW.kind <> 'CHARGE' AND line.amount <> NEW.amount) THEN
        RAISE EXCEPTION 'a bank entry made from a statement line is of that line''s account, sign and amount (default D-160)' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'bank entry %: the company and creator cannot change', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW))
   WHERE key NOT IN ('status', 'number', 'journal_id', 'reversal_journal_id', 'posted_by', 'posted_by_label', 'posted_at', 'reason')
     AND value IS DISTINCT FROM to_jsonb(OLD)->key;
  IF changed IS NOT NULL THEN
    RAISE EXCEPTION 'bank entry %: % cannot change; cancel it and enter it again', coalesce(OLD.number, 'draft'), changed USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'bank entry % is %; it cannot change', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT ((OLD.status = 'DRAFT' AND NEW.status IN ('POSTED', 'CANCELLED')) OR (OLD.status = 'POSTED' AND NEW.status = 'REVERSED')) THEN
    RAISE EXCEPTION 'bank entry %: it cannot move from % to %', coalesce(OLD.number, 'draft'), lower(OLD.status::text), lower(NEW.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NOT NULL AND (NEW.number IS DISTINCT FROM OLD.number OR NEW.journal_id IS DISTINCT FROM OLD.journal_id) THEN
    RAISE EXCEPTION 'bank entry %: its number and journal cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'CANCELLED' THEN
    IF NEW.number IS NOT NULL OR NEW.journal_id IS NOT NULL THEN
      RAISE EXCEPTION 'a cancelled bank entry has no number or journal' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'REVERSED' THEN
    IF NEW.reversal_journal_id IS NULL THEN
      RAISE EXCEPTION 'bank entry % is reversed by a reversal journal', NEW.number USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- DRAFT -> POSTED
  IF NEW.number IS NULL OR NEW.journal_id IS NULL OR NEW.posted_by IS NULL OR NEW.posted_by = NEW.created_by THEN
    RAISE EXCEPTION 'bank entry: posted with its number and journal by someone other than its creator (default D-160)' USING ERRCODE = 'restrict_violation';
  END IF;
  IF acct.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'bank entry: the account is closed' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT coalesce(sum(net_amount), 0), coalesce(sum(vat_amount), 0) INTO net_total, vat_total FROM bank_entry_lines WHERE entry_id = NEW.id;
  IF net_total <> NEW.net_amount OR vat_total <> NEW.vat_amount THEN
    RAISE EXCEPTION 'bank entry %: its lines must add up to it', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.kind IN ('CHARGE', 'INTEREST') THEN
    SELECT charges_account_id, interest_account_id INTO settings FROM treasury_settings WHERE company_id = NEW.company_id;
    IF EXISTS (SELECT 1 FROM bank_entry_lines l WHERE l.entry_id = NEW.id
                AND l.account_id IS DISTINCT FROM CASE WHEN NEW.kind = 'CHARGE' THEN settings.charges_account_id ELSE settings.interest_account_id END) THEN
      RAISE EXCEPTION 'bank entry %: charges and interest post only to the accounts in the treasury settings (default D-158)', NEW.number USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.statement_line_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM bank_match_items mi JOIN journal_lines jl ON jl.id = mi.journal_line_id
     WHERE mi.is_active AND jl.entry_id = NEW.journal_id
       AND EXISTS (SELECT 1 FROM bank_match_items si WHERE si.match_id = mi.match_id AND si.is_active AND si.statement_line_id = NEW.statement_line_id)) THEN
    RAISE EXCEPTION 'bank entry %: the statement line it was made from is matched to it when it posts (default D-160)', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_entries_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_entries FOR EACH ROW EXECUTE FUNCTION treasury_bank_entry_guard();
--> statement-breakpoint
-- 6. Entry lines: added only to a draft of the same company, on an active posting account of the company that is no control account
-- (other receipts never credit AR, AP, GR/IR or a bank account, D-162). Never changed or deleted.
CREATE FUNCTION treasury_bank_entry_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry record;
  acc record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'bank entry lines are never changed or deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, tenant_id, status::text AS status INTO entry FROM bank_entries WHERE id = NEW.entry_id;
  IF entry.company_id IS DISTINCT FROM NEW.company_id OR entry.tenant_id IS DISTINCT FROM NEW.tenant_id OR entry.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'a line is added to a draft bank entry of its company' USING ERRCODE = 'check_violation';
  END IF;
  SELECT company_id, is_active, control_kind INTO acc FROM gl_accounts WHERE id = NEW.account_id;
  IF acc.company_id IS DISTINCT FROM NEW.company_id OR NOT acc.is_active OR acc.control_kind IS NOT NULL
     OR EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = NEW.account_id) THEN
    RAISE EXCEPTION 'a bank entry line is on an active posting account of its company that is no control account (default D-162)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_entry_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_entry_lines FOR EACH ROW EXECUTE FUNCTION treasury_bank_entry_line_guard();
--> statement-breakpoint
-- 7. Bank accounts (replaces the 0037 rule, D-163): a BANK account is opened with an active bank of its company; a CASH account has
-- none. Both are linked to an active, reconcilable asset posting account of the company in their currency. Only the name and status
-- change; a closed account stays closed. Never deleted.
CREATE OR REPLACE FUNCTION treasury_bank_account_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF NEW.kind::text = 'BANK' THEN
    SELECT company_id, is_active INTO bank FROM banks WHERE id = NEW.bank_id;
    IF bank.company_id IS DISTINCT FROM NEW.company_id OR NOT bank.is_active THEN
      RAISE EXCEPTION 'a bank account is opened with an active bank of its company' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.bank_id IS NOT NULL THEN
    RAISE EXCEPTION 'a cash account has no bank (default D-163)' USING ERRCODE = 'check_violation';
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
-- 8. Cash accounts have no statements and no cheque books (D-163).
CREATE FUNCTION treasury_bank_kind_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM bank_accounts a WHERE a.id = NEW.bank_account_id AND a.kind::text = 'CASH') THEN
    RAISE EXCEPTION 'a cash account has no % (default D-163)', CASE TG_TABLE_NAME WHEN 'bank_statements' THEN 'bank statements' WHEN 'cheque_books' THEN 'cheque book' ELSE 'payment run' END USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_statements_kind_guard BEFORE INSERT ON bank_statements FOR EACH ROW EXECUTE FUNCTION treasury_bank_kind_guard();
--> statement-breakpoint
CREATE TRIGGER cheque_books_kind_guard BEFORE INSERT ON cheque_books FOR EACH ROW EXECUTE FUNCTION treasury_bank_kind_guard();
--> statement-breakpoint
CREATE TRIGGER payment_runs_kind_guard BEFORE INSERT ON payment_runs FOR EACH ROW EXECUTE FUNCTION treasury_bank_kind_guard();
--> statement-breakpoint
-- 9. Payment method (replaces the 0041 rule, D-163): a cash payment, like a cheque, names no supplier bank account; method CASH is
-- paid only from a CASH account, and a CASH account pays only by method CASH.
CREATE OR REPLACE FUNCTION treasury_payment_method_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run record;
  sba record;
  acct_kind text;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.run_id IS NOT NULL THEN
    SELECT company_id, bank_account_id, payment_date, method::text AS method, status::text AS status, created_by INTO run FROM payment_runs WHERE id = NEW.run_id;
    IF run.company_id IS DISTINCT FROM NEW.company_id OR run.bank_account_id <> NEW.bank_account_id OR run.payment_date <> NEW.payment_date
       OR run.method <> NEW.method::text OR run.status <> 'DRAFT' OR run.created_by <> NEW.created_by THEN
      RAISE EXCEPTION 'a payment joins a draft run of its company with the run''s bank account, date, method and creator' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT kind::text INTO acct_kind FROM bank_accounts WHERE id = NEW.bank_account_id;
    IF (acct_kind = 'CASH') <> (NEW.method::text = 'CASH') THEN
      RAISE EXCEPTION 'a cash payment is made from a cash account, and a cash account pays only in cash (default D-163)' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.method::text IN ('CHEQUE', 'CASH') THEN
    IF NEW.supplier_bank_account_id IS NOT NULL OR NEW.bank_details_verified_at IS NOT NULL THEN
      RAISE EXCEPTION 'a cheque or cash payment names no supplier bank account' USING ERRCODE = 'check_violation';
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
-- 10. Control lines (replaces the 0037 rule): the GL account of a bank or cash account also takes BANK_TRANSFER and BANK_ENTRY
-- vouchers (D-159 to D-162). Neither is a manual voucher type, so a manual journal still cannot post to it.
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
     OR (acc.control_kind::text = 'BANK' AND entry.voucher_type IN ('PAYMENT', 'RECEIPT', 'BANK_TRANSFER', 'BANK_ENTRY')) THEN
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
