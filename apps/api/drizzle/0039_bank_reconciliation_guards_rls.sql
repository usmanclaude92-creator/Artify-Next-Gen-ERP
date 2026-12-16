-- Plan T-19b (docs/adr/0008-t19-banking-treasury-plan.md section 19, defaults D-139 to D-147): row-level security, grants and
-- integrity rules for bank statement formats, statements and their lines, matches and reconciliations, and the refusal to reverse a
-- journal whose bank line is matched. Same model as 0037. Not applied to any hosted database.
ALTER TABLE bank_statement_formats ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_statements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_statement_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_matches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_match_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_reconciliations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 1. Policies: the active company's rows only. Nothing is deleted by request handlers.
CREATE POLICY bank_statement_formats_read ON bank_statement_formats FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_statement_formats_insert ON bank_statement_formats FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND updated_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY bank_statement_formats_update ON bank_statement_formats FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND updated_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY bank_statements_read ON bank_statements FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_statements_insert ON bank_statements FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND imported_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY bank_statement_lines_read ON bank_statement_lines FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_statement_lines_insert ON bank_statement_lines FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_matches_read ON bank_matches FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_matches_insert ON bank_matches FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND is_active);
--> statement-breakpoint
CREATE POLICY bank_matches_update ON bank_matches FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_match_items_read ON bank_match_items FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_match_items_insert ON bank_match_items FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND is_active);
--> statement-breakpoint
CREATE POLICY bank_match_items_update ON bank_match_items FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_reconciliations_read ON bank_reconciliations FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_reconciliations_insert ON bank_reconciliations FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND prepared_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY bank_reconciliations_update ON bank_reconciliations FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint

-- 2. Grants: statements and their lines are insert-only; matches are only undone; reconciliations move through their statuses.
GRANT SELECT, INSERT ON bank_statement_formats, bank_statements, bank_statement_lines, bank_matches, bank_match_items, bank_reconciliations TO afe_app;
--> statement-breakpoint
GRANT UPDATE (delimiter, has_header, date_format, date_column, value_date_column, amount_column, debit_column, credit_column, reference_column, counterparty_column, description_column, updated_by, updated_by_label) ON bank_statement_formats TO afe_app;
--> statement-breakpoint
GRANT UPDATE (is_active, undone_by, undone_by_label, undone_at) ON bank_matches TO afe_app;
--> statement-breakpoint
GRANT UPDATE (is_active) ON bank_match_items TO afe_app;
--> statement-breakpoint
GRANT UPDATE (book_balance, bank_balance, bank_only_total, book_only_total, difference, status, submitted_at, signed_by, signed_by_label, signed_at) ON bank_reconciliations TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON bank_statement_formats, bank_statements, bank_statement_lines, bank_matches, bank_match_items, bank_reconciliations FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. A CSV format belongs to an active bank account of its company; it is never deleted.
CREATE FUNCTION bank_format_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'statement formats are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id) THEN
    RAISE EXCEPTION 'a statement format stays with its bank account' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM bank_accounts a WHERE a.id = NEW.bank_account_id AND a.company_id = NEW.company_id AND a.status = 'ACTIVE') THEN
    RAISE EXCEPTION 'a statement format belongs to an active bank account of its company' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_statement_formats_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_statement_formats FOR EACH ROW EXECUTE FUNCTION bank_format_guard();
--> statement-breakpoint

-- 4. The posted balance of a bank account's GL account before a date (debit positive), in base amounts.
CREATE FUNCTION bank_book_balance_before(p_gl uuid, p_date date) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(l.base_debit - l.base_credit), 0)
  FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
  WHERE l.account_id = p_gl AND e.status = 'POSTED' AND e.posting_date < p_date
$$;
--> statement-breakpoint

-- 5. Statements are insert-only (D-140): on an active account of the company, in its currency, after the previous statement and
--    opening at its closing balance; the first one opens at the book balance before its first day.
CREATE FUNCTION bank_statement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acct bank_accounts%ROWTYPE;
  prev bank_statements%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'bank statements are never changed or deleted (default D-140)' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT * INTO acct FROM bank_accounts WHERE id = NEW.bank_account_id;
  IF acct.id IS NULL OR acct.company_id <> NEW.company_id OR acct.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'a statement belongs to an active bank account of its company' USING ERRCODE = 'check_violation';
  END IF;
  IF acct.currency <> NEW.currency THEN
    RAISE EXCEPTION 'the statement is in %, the account in % (default D-140)', NEW.currency, acct.currency USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO prev FROM bank_statements WHERE bank_account_id = NEW.bank_account_id ORDER BY statement_date DESC LIMIT 1;
  IF prev.id IS NOT NULL THEN
    IF NEW.statement_date <= prev.statement_date OR NEW.opening_balance <> prev.closing_balance THEN
      RAISE EXCEPTION 'a statement follows the previous one and opens at its closing balance % (default D-140)', prev.closing_balance USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.opening_balance <> bank_book_balance_before(acct.gl_account_id, NEW.from_date) THEN
    RAISE EXCEPTION 'the first statement opens at the book balance before % (default D-140)', NEW.from_date USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_statements_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_statements FOR EACH ROW EXECUTE FUNCTION bank_statement_guard();
--> statement-breakpoint
CREATE FUNCTION bank_statement_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s bank_statements%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'statement lines are never changed or deleted (default D-140)' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT * INTO s FROM bank_statements WHERE id = NEW.statement_id;
  IF s.id IS NULL OR s.company_id <> NEW.company_id OR s.bank_account_id <> NEW.bank_account_id OR NEW.booking_date < s.from_date OR NEW.booking_date > s.statement_date THEN
    RAISE EXCEPTION 'a statement line belongs to its statement''s account and lies within its dates' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM bank_statements p WHERE p.bank_account_id = s.bank_account_id AND p.statement_date < s.statement_date AND p.statement_date >= NEW.booking_date) THEN
    RAISE EXCEPTION 'a statement line is dated after the previous statement (default D-140)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_statement_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_statement_lines FOR EACH ROW EXECUTE FUNCTION bank_statement_line_guard();
--> statement-breakpoint
-- At commit: a statement has exactly its line count, and its lines sum to closing − opening (lines cannot be added later).
CREATE FUNCTION bank_statement_balance_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  sid uuid;
  s bank_statements%ROWTYPE;
  n integer;
  total numeric;
BEGIN
  IF TG_TABLE_NAME = 'bank_statements' THEN sid := NEW.id; ELSE sid := NEW.statement_id; END IF;
  SELECT * INTO s FROM bank_statements WHERE id = sid;
  SELECT count(*), COALESCE(SUM(amount), 0) INTO n, total FROM bank_statement_lines WHERE statement_id = sid;
  IF n <> s.line_count OR total <> s.closing_balance - s.opening_balance THEN
    RAISE EXCEPTION 'statement %: % line(s) summing to % do not match % line(s) and closing − opening % (default D-140)', s.statement_no, n, total, s.line_count, s.closing_balance - s.opening_balance USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bank_statements_balance_check AFTER INSERT ON bank_statements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank_statement_balance_check();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bank_statement_lines_balance_check AFTER INSERT ON bank_statement_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank_statement_balance_check();
--> statement-breakpoint

-- 6. Matches (D-142, D-143): items of the match's account (statement lines of its statements; posted journal lines of its GL account)
--    with their own amounts; a match is only undone, never while a signed reconciliation covers it.
CREATE FUNCTION bank_match_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'matches are undone, never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM bank_accounts a WHERE a.id = NEW.bank_account_id AND a.company_id = NEW.company_id) THEN
      RAISE EXCEPTION 'a match belongs to a bank account of its company' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT OLD.is_active OR NEW.is_active OR NEW.bank_account_id <> OLD.bank_account_id OR NEW.rule <> OLD.rule OR NEW.company_id <> OLD.company_id THEN
    RAISE EXCEPTION 'a match is only undone, once (default D-143)' USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'afe_app' AND NEW.undone_by IS DISTINCT FROM afe_user_id() THEN
    RAISE EXCEPTION 'a match is undone in the name of the person undoing it' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM bank_reconciliations r WHERE r.bank_account_id = OLD.bank_account_id AND r.status = 'SIGNED' AND r.signed_at > OLD.created_at) THEN
    RAISE EXCEPTION 'a signed reconciliation covers this match; it cannot be undone (default D-146)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_matches_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_matches FOR EACH ROW EXECUTE FUNCTION bank_match_guard();
--> statement-breakpoint
CREATE FUNCTION bank_match_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  m bank_matches%ROWTYPE;
  gl uuid;
  line_amount numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'match items are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT * INTO m FROM bank_matches WHERE id = NEW.match_id;
  IF TG_OP = 'UPDATE' THEN
    IF NOT OLD.is_active OR NEW.is_active OR m.is_active THEN
      RAISE EXCEPTION 'a match item is released only when its match is undone' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF m.id IS NULL OR NOT m.is_active OR m.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'a match item belongs to an active match of its company' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.statement_line_id IS NOT NULL THEN
    SELECT amount INTO line_amount FROM bank_statement_lines WHERE id = NEW.statement_line_id AND bank_account_id = m.bank_account_id;
  ELSE
    SELECT gl_account_id INTO gl FROM bank_accounts WHERE id = m.bank_account_id;
    SELECT l.base_debit - l.base_credit INTO line_amount FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.id = NEW.journal_line_id AND l.account_id = gl AND e.status = 'POSTED';
  END IF;
  IF line_amount IS NULL OR line_amount <> NEW.amount THEN
    RAISE EXCEPTION 'a match item is a statement line or a posted journal line of the bank account, at its own amount' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_match_items_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_match_items FOR EACH ROW EXECUTE FUNCTION bank_match_item_guard();
--> statement-breakpoint
-- At commit: an active match has a book line, its statement lines sum to its book lines, and book lines alone come at least in pairs.
CREATE FUNCTION bank_match_balance_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mid uuid;
  active boolean;
  bank_sum numeric;
  book_sum numeric;
  bank_n integer;
  book_n integer;
BEGIN
  IF TG_TABLE_NAME = 'bank_matches' THEN mid := NEW.id; ELSE mid := NEW.match_id; END IF;
  SELECT is_active INTO active FROM bank_matches WHERE id = mid;
  IF NOT active THEN
    IF EXISTS (SELECT 1 FROM bank_match_items WHERE match_id = mid AND is_active) THEN
      RAISE EXCEPTION 'an undone match keeps no active items' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM(amount) FILTER (WHERE statement_line_id IS NOT NULL), 0), COALESCE(SUM(amount) FILTER (WHERE journal_line_id IS NOT NULL), 0),
         count(*) FILTER (WHERE statement_line_id IS NOT NULL), count(*) FILTER (WHERE journal_line_id IS NOT NULL)
    INTO bank_sum, book_sum, bank_n, book_n FROM bank_match_items WHERE match_id = mid AND is_active;
  IF book_n = 0 OR bank_sum <> book_sum OR (bank_n = 0 AND book_n < 2) THEN
    RAISE EXCEPTION 'a match''s statement lines (%) must sum exactly to its book lines (%) (default D-143)', bank_sum, book_sum USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bank_matches_balance_check AFTER INSERT OR UPDATE ON bank_matches DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank_match_balance_check();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bank_match_items_balance_check AFTER INSERT OR UPDATE ON bank_match_items DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank_match_balance_check();
--> statement-breakpoint

-- 7. Reconciliations (D-145, D-146): figures change only in DRAFT; submitted with no difference; signed by someone other than the
--    preparer, in statement order, and then final.
CREATE FUNCTION bank_reconciliation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s bank_statements%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'reconciliations are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT * INTO s FROM bank_statements WHERE id = NEW.statement_id;
  IF TG_OP = 'INSERT' THEN
    IF s.id IS NULL OR s.bank_account_id <> NEW.bank_account_id OR s.company_id <> NEW.company_id OR s.statement_date <> NEW.statement_date OR s.closing_balance <> NEW.bank_balance THEN
      RAISE EXCEPTION 'a reconciliation is of a statement of its bank account, at its closing balance' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'SIGNED' THEN
    RAISE EXCEPTION 'a signed reconciliation is final (default D-146)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.bank_balance <> s.closing_balance THEN
    RAISE EXCEPTION 'the bank balance is the statement closing balance' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.book_balance, NEW.bank_only_total, NEW.book_only_total, NEW.difference) IS DISTINCT FROM (OLD.book_balance, OLD.bank_only_total, OLD.book_only_total, OLD.difference) THEN
    RAISE EXCEPTION 'figures change only while the reconciliation is a draft' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT ((OLD.status = 'DRAFT' AND NEW.status IN ('DRAFT', 'SUBMITTED')) OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('DRAFT', 'SIGNED'))) THEN
    RAISE EXCEPTION 'a reconciliation goes from DRAFT to SUBMITTED to SIGNED (or back to DRAFT when rejected)' USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'afe_app' AND NEW.status = 'SUBMITTED' AND OLD.status = 'DRAFT' AND OLD.prepared_by IS DISTINCT FROM afe_user_id() THEN
    RAISE EXCEPTION 'the preparer submits the reconciliation' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'SIGNED' THEN
    IF NEW.signed_by IS NULL OR NEW.signed_by = NEW.prepared_by OR (current_user = 'afe_app' AND NEW.signed_by IS DISTINCT FROM afe_user_id()) THEN
      RAISE EXCEPTION 'a reconciliation is signed off by someone other than its preparer (default D-146)' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM bank_statements p WHERE p.bank_account_id = NEW.bank_account_id AND p.statement_date < NEW.statement_date
               AND NOT EXISTS (SELECT 1 FROM bank_reconciliations r WHERE r.statement_id = p.id AND r.status = 'SIGNED')) THEN
      RAISE EXCEPTION 'earlier statements of the account must be signed off first (default D-146)' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_reconciliations_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_reconciliations FOR EACH ROW EXECUTE FUNCTION bank_reconciliation_guard();
--> statement-breakpoint

-- 8. A journal with a matched line on a bank account is not reversed until it is unmatched (default D-144).
CREATE FUNCTION bank_matched_reversal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reversal_of IS NOT NULL AND EXISTS (
    SELECT 1 FROM bank_match_items i JOIN journal_lines l ON l.id = i.journal_line_id WHERE i.is_active AND l.entry_id = NEW.reversal_of
  ) THEN
    RAISE EXCEPTION 'the journal has a bank line matched to a statement; undo the match before reversing it (default D-144)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_bank_match_guard BEFORE INSERT ON journal_entries FOR EACH ROW EXECUTE FUNCTION bank_matched_reversal_guard();
