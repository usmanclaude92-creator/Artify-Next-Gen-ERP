-- Plan T-16a: row-level security for the ledger, same model as 0003 and 0006. Not applied to any hosted database.
-- Request handlers (afe_app) read the active company's ledger, create drafts as themselves and post them; they never delete.
ALTER TABLE gl_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE journal_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE journal_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Chart of accounts: read only for request handlers until chart maintenance is built (T-16e).
CREATE POLICY gl_accounts_read ON gl_accounts FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY journal_entries_read ON journal_entries FOR SELECT TO afe_app
  USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
-- A journal is created in the active company, by the signed-in user, as a draft (posting is a separate, checked update).
CREATE POLICY journal_entries_insert ON journal_entries FOR INSERT TO afe_app
  WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
-- Only an unposted journal can be updated; whoever posts it is recorded as the poster.
CREATE POLICY journal_entries_update ON journal_entries FOR UPDATE TO afe_app
  USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND status <> 'POSTED')
  WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND (status <> 'POSTED' OR posted_by = afe_user_id()));
--> statement-breakpoint
CREATE POLICY journal_lines_read ON journal_lines FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY journal_lines_insert ON journal_lines FOR INSERT TO afe_app
  WITH CHECK (afe_company_in_scope(company_id)
    AND EXISTS (SELECT 1 FROM journal_entries e WHERE e.id = journal_lines.entry_id AND e.company_id = journal_lines.company_id AND e.status <> 'POSTED'));
--> statement-breakpoint
GRANT SELECT ON gl_accounts, journal_entries, journal_lines TO afe_app;
--> statement-breakpoint
GRANT INSERT ON journal_entries, journal_lines TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, period_id, posted_by, posted_by_label, posted_at) ON journal_entries TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON gl_accounts, journal_entries, journal_lines FROM %I', r);
    END IF;
  END LOOP;
END $$;
