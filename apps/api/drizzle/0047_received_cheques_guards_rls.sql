-- Plan T-19f (docs/adr/0008-t19-banking-treasury-plan.md section 27, defaults D-178 to D-187): row-level security, grants and
-- integrity rules for the register of cheques received from customers, the bounce exception to D-144 (D-182) and post-dated cheques
-- issued for supplier payments. Same model as 0037 to 0045. Not applied to any hosted database.
ALTER TABLE received_cheques ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 1. Policies: the active company's rows only. Nothing is deleted by request handlers.
CREATE POLICY received_cheques_read ON received_cheques FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY received_cheques_insert ON received_cheques FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'HELD');
--> statement-breakpoint
CREATE POLICY received_cheques_update ON received_cheques FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
-- 2. Grants: only the workflow columns change.
GRANT SELECT, INSERT ON received_cheques TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, deposit_bank_account_id, receipt_id, replaced_by_id, bounce_date, reason, deposited_by, deposited_by_label, deposited_at, decided_by, decided_by_label, decided_at) ON received_cheques TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON received_cheques FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
-- 3. Received cheques (D-178 to D-183): entered HELD for an active customer of the company in its base currency; the cheque's
-- details never change. HELD -> DEPOSITED (a draft receipt of the same customer and amount into the GL account of an active bank
-- account of the company, dated on or after the cheque date), RETURNED or CANCELLED (with a reason); DEPOSITED -> HELD (its receipt
-- cancelled), CLEARED (its receipt posted) or BOUNCED (with a reason; the receipt is cancelled or reversed by commit). CLEARED,
-- BOUNCED, RETURNED and CANCELLED are final. Never deleted.
CREATE FUNCTION received_cheque_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cust record;
  rcpt record;
  acct record;
  base char(3);
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'received cheque %: the register is never deleted from', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT company_id, currency, status::text AS status INTO cust FROM customers WHERE id = NEW.customer_id;
    SELECT base_currency INTO base FROM companies WHERE id = NEW.company_id;
    IF cust.company_id IS DISTINCT FROM NEW.company_id OR cust.status <> 'ACTIVE' OR cust.currency <> NEW.currency OR NEW.currency <> base THEN
      RAISE EXCEPTION 'a received cheque is from an active customer of the company, in its base currency (defaults D-178, D-187)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'HELD' OR NEW.receipt_id IS NOT NULL OR NEW.deposit_bank_account_id IS NOT NULL OR NEW.replaced_by_id IS NOT NULL
       OR NEW.deposited_by IS NOT NULL OR NEW.decided_by IS NOT NULL OR NEW.bounce_date IS NOT NULL THEN
      RAISE EXCEPTION 'a received cheque is entered held, off the ledger (default D-178)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.received_date > current_date THEN
      RAISE EXCEPTION 'a cheque is not received in the future' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.customer_id <> OLD.customer_id
     OR NEW.drawer_bank <> OLD.drawer_bank OR NEW.cheque_number <> OLD.cheque_number OR NEW.currency <> OLD.currency OR NEW.amount <> OLD.amount
     OR NEW.cheque_date <> OLD.cheque_date OR NEW.received_date <> OLD.received_date OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'received cheque %: its details never change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('CLEARED', 'BOUNCED', 'RETURNED', 'CANCELLED') THEN
    RAISE EXCEPTION 'received cheque % is %; it never changes again', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = OLD.status THEN
    IF NEW.receipt_id IS DISTINCT FROM OLD.receipt_id OR NEW.deposit_bank_account_id IS DISTINCT FROM OLD.deposit_bank_account_id OR NEW.replaced_by_id IS DISTINCT FROM OLD.replaced_by_id THEN
      RAISE EXCEPTION 'received cheque %: its receipt and accounts change only with its status', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT ((OLD.status = 'HELD' AND NEW.status IN ('DEPOSITED', 'RETURNED', 'CANCELLED')) OR (OLD.status = 'DEPOSITED' AND NEW.status IN ('HELD', 'CLEARED', 'BOUNCED'))) THEN
    RAISE EXCEPTION 'received cheque %: % cannot become %', OLD.number, lower(OLD.status::text), lower(NEW.status::text) USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'DEPOSITED' THEN
    SELECT company_id, customer_id, amount, status::text AS status, receipt_date, bank_account_id INTO rcpt FROM customer_receipts WHERE id = NEW.receipt_id;
    SELECT company_id, kind::text AS kind, status::text AS status, gl_account_id INTO acct FROM bank_accounts WHERE id = NEW.deposit_bank_account_id;
    IF rcpt.company_id IS DISTINCT FROM NEW.company_id OR rcpt.customer_id <> NEW.customer_id OR rcpt.amount <> NEW.amount OR rcpt.status <> 'DRAFT'
       OR rcpt.receipt_date < NEW.cheque_date OR rcpt.receipt_date > current_date THEN
      RAISE EXCEPTION 'received cheque %: deposited on or after its date as one draft receipt of the same customer and amount (default D-179)', OLD.number USING ERRCODE = 'check_violation';
    END IF;
    IF acct.company_id IS DISTINCT FROM NEW.company_id OR acct.kind <> 'BANK' OR acct.status <> 'ACTIVE' OR acct.gl_account_id <> rcpt.bank_account_id THEN
      RAISE EXCEPTION 'received cheque %: deposited into an active bank account of the company (default D-179)', OLD.number USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.deposited_by IS NULL OR NEW.deposited_at IS NULL OR (current_user = 'afe_app' AND NEW.deposited_by IS DISTINCT FROM afe_user_id()) THEN
      RAISE EXCEPTION 'received cheque %: a deposit records who made it and when', OLD.number USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'HELD' THEN
    SELECT status::text AS status INTO rcpt FROM customer_receipts WHERE id = OLD.receipt_id;
    IF rcpt.status <> 'CANCELLED' OR NEW.receipt_id IS NOT NULL OR NEW.deposit_bank_account_id IS NOT NULL THEN
      RAISE EXCEPTION 'received cheque %: it is held again only once its draft receipt is cancelled (default D-179)', OLD.number USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- CLEARED, BOUNCED, RETURNED, CANCELLED: the receipt and account stay as they were; the decision records who made it.
  IF NEW.receipt_id IS DISTINCT FROM OLD.receipt_id OR NEW.deposit_bank_account_id IS DISTINCT FROM OLD.deposit_bank_account_id THEN
    RAISE EXCEPTION 'received cheque %: its receipt and account do not change when it is decided', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.decided_by IS NULL OR NEW.decided_at IS NULL OR (current_user = 'afe_app' AND NEW.decided_by IS DISTINCT FROM afe_user_id()) THEN
    RAISE EXCEPTION 'received cheque %: a decision records who made it and when', OLD.number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'CLEARED' THEN
    SELECT status::text AS status INTO rcpt FROM customer_receipts WHERE id = OLD.receipt_id;
    IF rcpt.status <> 'POSTED' THEN
      RAISE EXCEPTION 'received cheque %: it clears only once its receipt is posted (default D-180)', OLD.number USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF length(trim(coalesce(NEW.reason, ''))) = 0 THEN
    RAISE EXCEPTION 'received cheque %: say why it is %', OLD.number, lower(NEW.status::text) USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'BOUNCED' AND NEW.bounce_date IS NULL THEN
    RAISE EXCEPTION 'received cheque %: a bounce records its date', OLD.number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'BOUNCED' AND NEW.bounce_date IS NOT NULL THEN
    RAISE EXCEPTION 'received cheque %: only a bounced cheque has a bounce date', OLD.number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.replaced_by_id IS DISTINCT FROM OLD.replaced_by_id THEN
    IF NEW.status <> 'RETURNED' OR NOT EXISTS (
      SELECT 1 FROM received_cheques r WHERE r.id = NEW.replaced_by_id AND r.id <> NEW.id AND r.customer_id = NEW.customer_id AND r.status <> 'CANCELLED') THEN
      RAISE EXCEPTION 'received cheque %: only a returned cheque names its replacement, another cheque of the same customer (default D-183)', OLD.number USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER received_cheques_guard BEFORE INSERT OR UPDATE OR DELETE ON received_cheques FOR EACH ROW EXECUTE FUNCTION received_cheque_guard();
--> statement-breakpoint
-- 4. At commit: a bounced cheque's receipt is cancelled or reversed (D-181). The ledger runs the deferred checks right after it
-- posts a journal, before the receipt is marked reversed, so a posted receipt whose journal already has its reversal also passes.
CREATE FUNCTION received_cheque_bounce_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'BOUNCED' AND NOT EXISTS (
    SELECT 1 FROM customer_receipts r WHERE r.id = NEW.receipt_id
       AND (r.status IN ('CANCELLED', 'REVERSED') OR (r.status = 'POSTED' AND EXISTS (SELECT 1 FROM journal_entries e WHERE e.reversal_of = r.journal_id)))) THEN
    RAISE EXCEPTION 'received cheque %: a bounced cheque''s receipt is cancelled or reversed (default D-181)', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER received_cheques_bounce_check AFTER UPDATE ON received_cheques DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION received_cheque_bounce_check();
--> statement-breakpoint
-- 5. A journal with a matched line on a bank account is not reversed until it is unmatched (D-144, replaces the 0039 rule), except
-- the posted receipt of a cheque that bounced (D-182): the deposit stays matched and the reversal is a new book item that meets the
-- bank's return line.
CREATE OR REPLACE FUNCTION bank_matched_reversal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reversal_of IS NOT NULL AND EXISTS (
    SELECT 1 FROM bank_match_items i JOIN journal_lines l ON l.id = i.journal_line_id WHERE i.is_active AND l.entry_id = NEW.reversal_of
  ) AND NOT EXISTS (
    SELECT 1 FROM customer_receipts r JOIN received_cheques c ON c.receipt_id = r.id
     WHERE r.journal_id = NEW.reversal_of AND r.status = 'POSTED' AND c.status = 'BOUNCED'
  ) THEN
    RAISE EXCEPTION 'the journal has a bank line matched to a statement; undo the match before reversing it (default D-144)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 6. The cheque register (replaces the 0041 rule; D-152, D-184, D-185): each leaf is the next number of the account's active book.
-- An issued cheque pays one released cheque payment of the same account for its amount; a post-dated leaf is handed over for an
-- approved cheque payment of the same account dated after today, outside a run, for its amount and dated its payment date; a spoiled
-- leaf is entered VOID with a reason and no payment. Afterwards a post-dated leaf becomes ISSUED once its payment is released, or
-- VOID with a reason while the payment is still approved; an issued cheque only becomes VOID, with a reason, once its payment is
-- reversed. Never deleted.
CREATE OR REPLACE FUNCTION treasury_cheque_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
      RAISE EXCEPTION 'a cheque is entered issued, post-dated, or void as a spoiled leaf' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'VOID' THEN
      IF NEW.payment_id IS NOT NULL OR NEW.amount IS NOT NULL THEN
        RAISE EXCEPTION 'a spoiled leaf pays nothing' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END IF;
    SELECT company_id, bank_account_id, method::text AS method, status::text AS status, amount, payment_date, run_id INTO pay FROM supplier_payments WHERE id = NEW.payment_id;
    IF pay.company_id IS DISTINCT FROM NEW.company_id OR pay.bank_account_id <> NEW.bank_account_id OR pay.method <> 'CHEQUE'
       OR NEW.amount IS DISTINCT FROM pay.amount OR length(trim(NEW.payee)) = 0 THEN
      RAISE EXCEPTION 'cheque %: written for a cheque payment of the same account, for its amount, to its payee', NEW.cheque_number USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'ISSUED' AND pay.status <> 'POSTED' THEN
      RAISE EXCEPTION 'cheque %: issued for a released cheque payment (default D-152)', NEW.cheque_number USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'POST_DATED' AND (pay.status <> 'APPROVED' OR pay.run_id IS NOT NULL OR pay.payment_date <= current_date OR NEW.cheque_date <> pay.payment_date) THEN
      RAISE EXCEPTION 'cheque %: a post-dated cheque is handed over for an approved payment dated after today, outside a run, on its date (default D-184)', NEW.cheque_number USING ERRCODE = 'check_violation';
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
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  SELECT status::text AS status INTO pay FROM supplier_payments WHERE id = OLD.payment_id;
  IF OLD.status = 'POST_DATED' AND NEW.status = 'ISSUED' THEN
    IF pay.status <> 'POSTED' THEN
      RAISE EXCEPTION 'cheque %: a post-dated cheque is issued when its payment is released (default D-184)', OLD.cheque_number USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'VOID' AND NEW.voided_by IS NOT NULL AND NEW.voided_at IS NOT NULL
     AND ((OLD.status = 'ISSUED' AND pay.status = 'REVERSED') OR (OLD.status = 'POST_DATED' AND pay.status = 'APPROVED')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'cheque %: an issued cheque is voided only by reversing its payment, a post-dated one only before its payment is released (defaults D-152, D-185)', OLD.cheque_number USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
-- 7. Supplier payments with post-dated cheques (D-184, D-185): a cheque payment is released only on or after its date; while a
-- post-dated leaf is out, the payment's supplier, account, method, amount and date stay as they are and it is neither cancelled nor
-- sent back.
CREATE FUNCTION treasury_post_dated_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'POSTED' AND OLD.status <> 'POSTED' AND NEW.method = 'CHEQUE' AND NEW.payment_date > current_date THEN
    RAISE EXCEPTION 'supplier payment: a cheque dated % is released on or after that date (default D-184)', NEW.payment_date USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM issued_cheques c WHERE c.payment_id = OLD.id AND c.status = 'POST_DATED') THEN
    IF NEW.supplier_id <> OLD.supplier_id OR NEW.bank_account_id <> OLD.bank_account_id OR NEW.method <> OLD.method OR NEW.amount <> OLD.amount OR NEW.payment_date <> OLD.payment_date THEN
      RAISE EXCEPTION 'supplier payment: its post-dated cheque is out; the payment does not change (default D-185)' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status NOT IN ('APPROVED', 'POSTED') THEN
      RAISE EXCEPTION 'supplier payment: void its post-dated cheque before the payment is cancelled or sent back (default D-185)' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER supplier_payments_post_dated_guard BEFORE UPDATE ON supplier_payments FOR EACH ROW EXECUTE FUNCTION treasury_post_dated_payment_guard();
