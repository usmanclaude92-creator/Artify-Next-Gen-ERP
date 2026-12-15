-- Plan T-16a: ledger integrity enforced by the database itself, whatever the application does. Not applied to any hosted database.
-- 1. Self-references (drizzle cannot declare them in the table definitions).
ALTER TABLE gl_accounts ADD CONSTRAINT gl_accounts_parent_fk FOREIGN KEY (parent_id) REFERENCES gl_accounts(id);
--> statement-breakpoint
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_reversal_of_fk FOREIGN KEY (reversal_of) REFERENCES journal_entries(id);
--> statement-breakpoint

-- 2. A posted journal is never changed or deleted (corrections are reversals). Drafts keep their identity columns.
CREATE FUNCTION finance_journal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'POSTED' THEN
      RAISE EXCEPTION 'journal % is posted and cannot be deleted; reverse it instead', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'POSTED' THEN
    RAISE EXCEPTION 'journal % is posted and cannot be changed; reverse it instead', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.company_id <> OLD.company_id OR NEW.number <> OLD.number
     OR NEW.reversal_of IS DISTINCT FROM OLD.reversal_of THEN
    RAISE EXCEPTION 'the identity of journal % cannot be changed', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_guard BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION finance_journal_guard();
--> statement-breakpoint

-- 3. Lines: never added to, changed in or removed from a posted journal; always in the journal's company and on an account of that company.
CREATE FUNCTION finance_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry_status journal_status;
  entry_company uuid;
  account_company uuid;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT status INTO entry_status FROM journal_entries WHERE id = OLD.entry_id;
    IF entry_status = 'POSTED' THEN
      RAISE EXCEPTION 'lines of a posted journal cannot be changed or deleted' USING ERRCODE = 'restrict_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
  END IF;
  SELECT status, company_id INTO entry_status, entry_company FROM journal_entries WHERE id = NEW.entry_id;
  IF entry_status = 'POSTED' THEN
    RAISE EXCEPTION 'lines cannot be added to a posted journal' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id INTO account_company FROM gl_accounts WHERE id = NEW.account_id;
  IF NEW.company_id IS DISTINCT FROM entry_company OR account_company IS DISTINCT FROM entry_company THEN
    RAISE EXCEPTION 'a journal line must belong to the journal''s company and use an account of that company' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION finance_line_guard();
--> statement-breakpoint

-- 4. Nobody empties the ledger.
CREATE FUNCTION finance_reject_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% cannot be truncated', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_no_truncate BEFORE TRUNCATE ON journal_entries FOR EACH STATEMENT EXECUTE FUNCTION finance_reject_truncate();
--> statement-breakpoint
CREATE TRIGGER journal_lines_no_truncate BEFORE TRUNCATE ON journal_lines FOR EACH STATEMENT EXECUTE FUNCTION finance_reject_truncate();
--> statement-breakpoint

-- 5. When a journal is posted (checked at commit, so the lines can be written in the same transaction): at least two lines,
-- balanced in the base currency, totals equal to the lines, the posting date inside the journal's period of the same company,
-- and a reversal only of a posted journal of the same company that is not itself a reversal. Request handlers (role afe_app)
-- may also only post into an OPEN period; the owner role (migrations and demo seed) may load history into closed periods.
CREATE FUNCTION finance_posting_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_count integer;
  sum_debit numeric;
  sum_credit numeric;
  p record;
  original record;
BEGIN
  IF NEW.status <> 'POSTED' THEN
    RETURN NULL;
  END IF;
  SELECT count(*), coalesce(sum(base_debit), 0), coalesce(sum(base_credit), 0) INTO line_count, sum_debit, sum_credit
    FROM journal_lines WHERE entry_id = NEW.id;
  IF line_count < 2 THEN
    RAISE EXCEPTION 'posted journal % needs at least two lines', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  IF sum_debit <> sum_credit THEN
    RAISE EXCEPTION 'posted journal % is not balanced (% against %)', NEW.number, sum_debit, sum_credit USING ERRCODE = 'check_violation';
  END IF;
  IF sum_debit <> NEW.total_debit OR sum_credit <> NEW.total_credit THEN
    RAISE EXCEPTION 'the totals of journal % do not match its lines', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  SELECT company_id, starts_on, ends_on, status INTO p FROM fiscal_periods WHERE id = NEW.period_id;
  IF NOT FOUND OR p.company_id <> NEW.company_id OR NEW.posting_date < p.starts_on OR NEW.posting_date > p.ends_on THEN
    RAISE EXCEPTION 'journal % must be posted in the period of its company that contains its posting date', NEW.number USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'afe_app' AND p.status <> 'OPEN' THEN
    RAISE EXCEPTION 'journal % cannot be posted: its period is %', NEW.number, lower(p.status::text) USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.reversal_of IS NOT NULL THEN
    SELECT company_id, status, reversal_of INTO original FROM journal_entries WHERE id = NEW.reversal_of;
    IF NOT FOUND OR original.company_id <> NEW.company_id OR original.status <> 'POSTED' OR original.reversal_of IS NOT NULL THEN
      RAISE EXCEPTION 'journal % can only reverse a posted journal of the same company that is not itself a reversal', NEW.number USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_posting_check AFTER INSERT OR UPDATE ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_posting_check();
