-- ROLLBACK for migration 0047_received_cheques_guards_rls (plan T-19f): removes the row-level security, grants and guards of the
-- received cheques register and the post-dated payment guard, and puts back the 0039 matched-reversal rule and the 0041 cheque
-- register rule. Run by hand, before the 0046 down script, with the owner's approval; the table and its rows stay (see 0046's down
-- script). Void any POST_DATED leaf first: the 0041 rule does not know that status.
DROP TRIGGER IF EXISTS supplier_payments_post_dated_guard ON supplier_payments;
DROP FUNCTION IF EXISTS treasury_post_dated_payment_guard();
DROP TRIGGER IF EXISTS received_cheques_bounce_check ON received_cheques;
DROP FUNCTION IF EXISTS received_cheque_bounce_check();
DROP TRIGGER IF EXISTS received_cheques_guard ON received_cheques;
DROP FUNCTION IF EXISTS received_cheque_guard();
-- The matched-reversal guard as 0039 made it.
CREATE OR REPLACE FUNCTION bank_matched_reversal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reversal_of IS NOT NULL AND EXISTS (
    SELECT 1 FROM bank_match_items i JOIN journal_lines l ON l.id = i.journal_line_id WHERE i.is_active AND l.entry_id = NEW.reversal_of
  ) THEN
    RAISE EXCEPTION 'the journal has a bank line matched to a statement; undo the match before reversing it (default D-144)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
-- The cheque register guard as 0041 made it.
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
DROP POLICY IF EXISTS received_cheques_read ON received_cheques;
DROP POLICY IF EXISTS received_cheques_insert ON received_cheques;
DROP POLICY IF EXISTS received_cheques_update ON received_cheques;
REVOKE ALL ON received_cheques FROM afe_app;
ALTER TABLE received_cheques DISABLE ROW LEVEL SECURITY;
