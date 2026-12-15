-- ROLLBACK for migration 0008_finance_ledger_guards (plan T-16a). Run by hand with the owner's approval, after 0009's down script.
-- Removes the immutability and posting checks: posted journals become editable again. Never run it on a database with real books.
-- Also delete the 0008 row from drizzle.__drizzle_migrations so drizzle can re-apply it later.
DROP TRIGGER IF EXISTS journal_entries_posting_check ON journal_entries;
DROP TRIGGER IF EXISTS journal_entries_no_truncate ON journal_entries;
DROP TRIGGER IF EXISTS journal_lines_no_truncate ON journal_lines;
DROP TRIGGER IF EXISTS journal_lines_guard ON journal_lines;
DROP TRIGGER IF EXISTS journal_entries_guard ON journal_entries;
DROP FUNCTION IF EXISTS finance_posting_check();
DROP FUNCTION IF EXISTS finance_reject_truncate();
DROP FUNCTION IF EXISTS finance_line_guard();
DROP FUNCTION IF EXISTS finance_journal_guard();
ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_reversal_of_fk;
ALTER TABLE gl_accounts DROP CONSTRAINT IF EXISTS gl_accounts_parent_fk;
