-- Plan T-19e (docs/adr/0008-t19-banking-treasury-plan.md section 25, defaults D-168 to D-177): row-level security, grants and
-- integrity rules for petty cash funds, vouchers and their lines, cash counts, replenishment transfers and the use of a fund's cash
-- account. Same model as 0037, 0039, 0041 and 0043. Not applied to any hosted database.
ALTER TABLE petty_cash_funds ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE petty_cash_vouchers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE petty_cash_voucher_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE petty_cash_counts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 1. Policies: the active company's rows only. Nothing is deleted by request handlers.
CREATE POLICY petty_cash_funds_read ON petty_cash_funds FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY petty_cash_funds_insert ON petty_cash_funds FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'ACTIVE');
--> statement-breakpoint
CREATE POLICY petty_cash_funds_update ON petty_cash_funds FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND updated_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY petty_cash_vouchers_read ON petty_cash_vouchers FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY petty_cash_vouchers_insert ON petty_cash_vouchers FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY petty_cash_vouchers_update ON petty_cash_vouchers FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY petty_cash_voucher_lines_read ON petty_cash_voucher_lines FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY petty_cash_voucher_lines_insert ON petty_cash_voucher_lines FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY petty_cash_counts_read ON petty_cash_counts FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY petty_cash_counts_insert ON petty_cash_counts FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND counted_by = afe_user_id() AND status = 'RECORDED');
--> statement-breakpoint
CREATE POLICY petty_cash_counts_update ON petty_cash_counts FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
-- 2. Grants: voucher lines are insert-only; the rest change only in the columns their workflow needs.
GRANT SELECT, INSERT ON petty_cash_funds, petty_cash_vouchers, petty_cash_voucher_lines, petty_cash_counts TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, custodian_id, custodian_label, imprest_amount, voucher_limit, status, updated_by, updated_by_label, updated_at, closed_at, reason) ON petty_cash_funds TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, number, submitted_at, journal_id, reversal_journal_id, replenishment_transfer_id, posted_by, posted_by_label, posted_at, reason) ON petty_cash_vouchers TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, number, signed_by, signed_by_label, signed_at, journal_id, reason) ON petty_cash_counts TO afe_app;
--> statement-breakpoint
GRANT UPDATE (petty_cash_difference_account_id) ON treasury_settings TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON petty_cash_funds, petty_cash_vouchers, petty_cash_voucher_lines, petty_cash_counts FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
-- 3. Helpers: the posted balance of a GL account, and the vouchers of a fund submitted and not yet posted (the cash spoken for).
CREATE FUNCTION petty_cash_gl_balance(p_account uuid) RETURNS numeric LANGUAGE sql STABLE AS
  $$ SELECT coalesce(sum(l.base_debit - l.base_credit), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.account_id = p_account AND e.status = 'POSTED' $$;
--> statement-breakpoint
CREATE FUNCTION petty_cash_submitted(p_fund uuid, p_except uuid) RETURNS numeric LANGUAGE sql STABLE AS
  $$ SELECT coalesce(sum(amount), 0) FROM petty_cash_vouchers WHERE fund_id = p_fund AND status = 'SUBMITTED' AND id IS DISTINCT FROM p_except $$;
--> statement-breakpoint
-- A member of the company: request handlers (afe_app) cannot read other members' rows, so they ask the 0037 helper; the owner
-- connection reads the memberships directly.
CREATE FUNCTION petty_cash_is_member(p_user uuid, p_company uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF current_user = 'afe_app' THEN
    RETURN treasury_member_name(p_user, p_company) IS NOT NULL;
  END IF;
  RETURN EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = p_user AND m.company_id = p_company);
END;
$$;
--> statement-breakpoint
-- 4. Treasury settings (replaces the 0043 rule): the charges, interest and petty cash difference accounts are active posting
-- accounts of the company that are no control account (D-158, D-173). Never deleted.
CREATE OR REPLACE FUNCTION treasury_settings_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'treasury settings are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id) THEN
    RAISE EXCEPTION 'treasury settings stay with their company' USING ERRCODE = 'restrict_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM gl_accounts a
     WHERE a.id IN (NEW.charges_account_id, NEW.interest_account_id, NEW.petty_cash_difference_account_id)
       AND (a.company_id <> NEW.company_id OR NOT a.is_active OR a.control_kind IS NOT NULL OR EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = a.id))) THEN
    RAISE EXCEPTION 'the treasury accounts are active posting accounts of the company that are no control account (defaults D-158, D-173)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 5. Funds (D-168, D-169, D-175): on an active CASH account of the company that carries no other fund, with a custodian who is a
-- member of the company. The account and company never change; the custodian changes only while no voucher is open; a fund closes
-- only with nothing open and a zero balance, and stays closed. Never deleted.
CREATE FUNCTION petty_cash_fund_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acct record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'petty cash fund %: funds are never deleted; close it instead', OLD.code USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, kind::text AS kind, status::text AS status, gl_account_id INTO acct FROM bank_accounts WHERE id = NEW.bank_account_id;
  IF TG_OP = 'INSERT' THEN
    IF acct.company_id IS DISTINCT FROM NEW.company_id OR acct.kind <> 'CASH' OR acct.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'a petty cash fund is kept on an active cash account of its company (default D-168)' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT petty_cash_is_member(NEW.custodian_id, NEW.company_id) THEN
      RAISE EXCEPTION 'the custodian of a petty cash fund is a member of its company (default D-168)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.bank_account_id <> OLD.bank_account_id OR NEW.code <> OLD.code OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'petty cash fund %: its company, code, account and creator cannot change', OLD.code USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'petty cash fund % is closed; it cannot change', OLD.code USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.custodian_id <> OLD.custodian_id THEN
    IF NOT petty_cash_is_member(NEW.custodian_id, NEW.company_id) THEN
      RAISE EXCEPTION 'the custodian of a petty cash fund is a member of its company (default D-168)' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM petty_cash_vouchers v WHERE v.fund_id = NEW.id AND v.status IN ('DRAFT', 'SUBMITTED')) THEN
      RAISE EXCEPTION 'petty cash fund %: the custodian changes only when no voucher is open', OLD.code USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF NEW.status = 'CLOSED' THEN
    IF EXISTS (SELECT 1 FROM petty_cash_vouchers v WHERE v.fund_id = NEW.id AND v.status IN ('DRAFT', 'SUBMITTED'))
       OR EXISTS (SELECT 1 FROM bank_transfers t WHERE t.petty_cash_fund_id = NEW.id AND t.status IN ('DRAFT', 'SUBMITTED', 'APPROVED'))
       OR petty_cash_gl_balance(acct.gl_account_id) <> 0 THEN
      RAISE EXCEPTION 'petty cash fund % closes only with nothing open and a zero balance (default D-175)', OLD.code USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER petty_cash_funds_guard BEFORE INSERT OR UPDATE OR DELETE ON petty_cash_funds FOR EACH ROW EXECUTE FUNCTION petty_cash_fund_guard();
--> statement-breakpoint
-- 6. Vouchers (D-169, D-170, D-172): entered by the fund's custodian on an active fund of the company, dated no later than today, within
-- the voucher limit; submitted only while the fund's cash not spoken for covers it; posted once, with its number and journal, by
-- someone who is neither its creator nor the custodian, with lines that add up to it. Linked to a replenishment only once posted, and
-- only to an open replenishment of its fund while the previous one (if any) is cancelled or reversed. Not reversed while a live
-- replenishment covers it. Never deleted.
CREATE FUNCTION petty_cash_voucher_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fund record;
  xfer record;
  old_xfer record;
  net_total numeric;
  vat_total numeric;
  changed text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'petty cash voucher %: vouchers are never deleted; cancel or reverse it', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT f.company_id, f.status::text AS status, f.custodian_id, f.voucher_limit, a.gl_account_id, trim(a.currency) AS currency
    INTO fund FROM petty_cash_funds f JOIN bank_accounts a ON a.id = f.bank_account_id WHERE f.id = NEW.fund_id;
  IF TG_OP = 'INSERT' THEN
    IF fund.company_id IS DISTINCT FROM NEW.company_id OR fund.status <> 'ACTIVE' OR fund.currency <> trim(NEW.currency) THEN
      RAISE EXCEPTION 'a voucher is entered on an active petty cash fund of its company in its currency' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.created_by <> fund.custodian_id THEN
      RAISE EXCEPTION 'a petty cash voucher is entered by the fund''s custodian (default D-170)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.voucher_date > current_date OR NEW.amount > fund.voucher_limit THEN
      RAISE EXCEPTION 'a petty cash voucher is dated no later than today and within the fund''s voucher limit (default D-169)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.number IS NOT NULL OR NEW.journal_id IS NOT NULL OR NEW.posted_by IS NOT NULL OR NEW.replenishment_transfer_id IS NOT NULL THEN
      RAISE EXCEPTION 'a new voucher is a draft with no number, journal or replenishment' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'petty cash voucher %: the company and creator cannot change', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW))
   WHERE key NOT IN ('status', 'number', 'submitted_at', 'journal_id', 'reversal_journal_id', 'replenishment_transfer_id', 'posted_by', 'posted_by_label', 'posted_at', 'reason')
     AND value IS DISTINCT FROM to_jsonb(OLD)->key;
  IF changed IS NOT NULL THEN
    RAISE EXCEPTION 'petty cash voucher %: % cannot change; cancel it and enter it again', coalesce(OLD.number, 'draft'), changed USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'petty cash voucher % is %; it cannot change', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT ((OLD.status = NEW.status AND OLD.status = 'POSTED')
       OR (OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'CANCELLED'))
       OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('DRAFT', 'POSTED', 'CANCELLED'))
       OR (OLD.status = 'POSTED' AND NEW.status = 'REVERSED')) THEN
    RAISE EXCEPTION 'petty cash voucher %: it cannot move from % to %', coalesce(OLD.number, 'draft'), lower(OLD.status::text), lower(NEW.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NOT NULL AND (NEW.number IS DISTINCT FROM OLD.number OR NEW.journal_id IS DISTINCT FROM OLD.journal_id) THEN
    RAISE EXCEPTION 'petty cash voucher %: its number and journal cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  -- The replenishment link: only on a posted voucher, to an open replenishment of the same fund, replacing none or a dead one.
  IF NEW.replenishment_transfer_id IS DISTINCT FROM OLD.replenishment_transfer_id THEN
    IF NEW.status <> 'POSTED' OR OLD.status <> 'POSTED' OR NEW.replenishment_transfer_id IS NULL THEN
      RAISE EXCEPTION 'petty cash voucher %: only a posted voucher joins a replenishment, and it does not leave one', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT petty_cash_fund_id, status::text AS status INTO xfer FROM bank_transfers WHERE id = NEW.replenishment_transfer_id;
    IF xfer.petty_cash_fund_id IS DISTINCT FROM NEW.fund_id OR xfer.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'petty cash voucher %: it joins a new replenishment of its own fund (default D-172)', OLD.number USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.replenishment_transfer_id IS NOT NULL THEN
      SELECT status::text AS status INTO old_xfer FROM bank_transfers WHERE id = OLD.replenishment_transfer_id;
      IF old_xfer.status NOT IN ('CANCELLED', 'REVERSED') THEN
        RAISE EXCEPTION 'petty cash voucher % is already in a replenishment (default D-172)', OLD.number USING ERRCODE = 'restrict_violation';
      END IF;
    END IF;
  END IF;
  IF NEW.status = 'CANCELLED' OR (NEW.status = 'DRAFT' AND OLD.status = 'SUBMITTED') THEN
    IF NEW.number IS NOT NULL OR NEW.journal_id IS NOT NULL THEN
      RAISE EXCEPTION 'a voucher that is not posted has no number or journal' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'REVERSED' THEN
    IF NEW.reversal_journal_id IS NULL THEN
      RAISE EXCEPTION 'petty cash voucher % is reversed by a reversal journal', NEW.number USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.replenishment_transfer_id IS NOT NULL AND EXISTS (SELECT 1 FROM bank_transfers t WHERE t.id = NEW.replenishment_transfer_id AND t.status NOT IN ('CANCELLED', 'REVERSED')) THEN
      RAISE EXCEPTION 'petty cash voucher % is covered by a replenishment; cancel or reverse the replenishment first (default D-172)', NEW.number USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'SUBMITTED' THEN
    IF fund.status <> 'ACTIVE' OR NEW.amount > fund.voucher_limit OR NEW.amount > petty_cash_gl_balance(fund.gl_account_id) - petty_cash_submitted(NEW.fund_id, NEW.id) THEN
      RAISE EXCEPTION 'petty cash voucher: submitted only on an active fund, within the voucher limit and the cash not already spoken for (default D-169)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'POSTED' AND OLD.status = 'SUBMITTED' THEN
    IF NEW.number IS NULL OR NEW.journal_id IS NULL OR NEW.posted_by IS NULL OR NEW.posted_by = NEW.created_by OR NEW.posted_by = fund.custodian_id THEN
      RAISE EXCEPTION 'petty cash voucher: posted with its number and journal by someone other than its creator and the custodian (default D-170)' USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT coalesce(sum(net_amount), 0), coalesce(sum(vat_amount), 0) INTO net_total, vat_total FROM petty_cash_voucher_lines WHERE voucher_id = NEW.id;
    IF net_total <> NEW.net_amount OR vat_total <> NEW.vat_amount THEN
      RAISE EXCEPTION 'petty cash voucher %: its lines must add up to it', NEW.number USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER petty_cash_vouchers_guard BEFORE INSERT OR UPDATE OR DELETE ON petty_cash_vouchers FOR EACH ROW EXECUTE FUNCTION petty_cash_voucher_guard();
--> statement-breakpoint
-- 7. Voucher lines: added only to a draft of the same company, on an active posting account of the company that is no control
-- account, with a tax code of the company that is not a reverse charge (D-170, D-171). Never changed or deleted.
CREATE FUNCTION petty_cash_voucher_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v record;
  acc record;
  tax record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'petty cash voucher lines are never changed or deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, tenant_id, status::text AS status INTO v FROM petty_cash_vouchers WHERE id = NEW.voucher_id;
  IF v.company_id IS DISTINCT FROM NEW.company_id OR v.tenant_id IS DISTINCT FROM NEW.tenant_id OR v.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'a line is added to a draft petty cash voucher of its company' USING ERRCODE = 'check_violation';
  END IF;
  SELECT company_id, is_active, control_kind INTO acc FROM gl_accounts WHERE id = NEW.account_id;
  IF acc.company_id IS DISTINCT FROM NEW.company_id OR NOT acc.is_active OR acc.control_kind IS NOT NULL
     OR EXISTS (SELECT 1 FROM gl_accounts c WHERE c.parent_id = NEW.account_id) THEN
    RAISE EXCEPTION 'a petty cash voucher line is on an active posting account of its company that is no control account (default D-170)' USING ERRCODE = 'check_violation';
  END IF;
  SELECT company_id, treatment::text AS treatment INTO tax FROM tax_codes WHERE id = NEW.tax_code_id;
  IF tax.company_id IS DISTINCT FROM NEW.company_id OR tax.treatment = 'REVERSE_CHARGE' THEN
    RAISE EXCEPTION 'a petty cash voucher line takes a tax code of its company that is not a reverse charge (default D-171)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER petty_cash_voucher_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON petty_cash_voucher_lines FOR EACH ROW EXECUTE FUNCTION petty_cash_voucher_line_guard();
--> statement-breakpoint
-- 8. Counts (D-173): recorded by the fund's custodian on an active fund; signed off by someone other than the counter and the
-- custodian; with a difference, only once the difference account is set and with the difference journal and its number. Final once
-- signed or cancelled. Never deleted.
CREATE FUNCTION petty_cash_count_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fund record;
  changed text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'petty cash counts are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, status::text AS status, custodian_id INTO fund FROM petty_cash_funds WHERE id = NEW.fund_id;
  IF TG_OP = 'INSERT' THEN
    IF fund.company_id IS DISTINCT FROM NEW.company_id OR fund.status <> 'ACTIVE' OR NEW.counted_by <> fund.custodian_id THEN
      RAISE EXCEPTION 'a cash count is recorded by the custodian of an active fund of its company (default D-173)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.number IS NOT NULL OR NEW.journal_id IS NOT NULL OR NEW.signed_by IS NOT NULL OR NEW.count_date > current_date THEN
      RAISE EXCEPTION 'a new count is dated no later than today, with no sign-off, number or journal' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW))
   WHERE key NOT IN ('status', 'number', 'signed_by', 'signed_by_label', 'signed_at', 'journal_id', 'reason')
     AND value IS DISTINCT FROM to_jsonb(OLD)->key;
  IF changed IS NOT NULL THEN
    RAISE EXCEPTION 'petty cash count: % cannot change; record a new count', changed USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'RECORDED' OR NEW.status NOT IN ('SIGNED', 'CANCELLED') THEN
    RAISE EXCEPTION 'petty cash count: a recorded count is signed off or cancelled once, and is then final' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'CANCELLED' THEN
    IF NEW.number IS NOT NULL OR NEW.journal_id IS NOT NULL OR NEW.signed_by IS NOT NULL THEN
      RAISE EXCEPTION 'a cancelled count has no sign-off, number or journal' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.signed_by IS NULL OR NEW.signed_by = NEW.counted_by OR NEW.signed_by = fund.custodian_id THEN
    RAISE EXCEPTION 'petty cash count: signed off by someone other than the counter and the custodian (default D-173)' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.difference = 0 THEN
    IF NEW.number IS NOT NULL OR NEW.journal_id IS NOT NULL THEN
      RAISE EXCEPTION 'a count without a difference posts nothing' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.number IS NULL OR NEW.journal_id IS NULL OR NOT EXISTS (SELECT 1 FROM treasury_settings s WHERE s.company_id = NEW.company_id AND s.petty_cash_difference_account_id IS NOT NULL) THEN
    RAISE EXCEPTION 'petty cash count: a difference is signed off only with the difference account set and its journal posted (default D-173)' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER petty_cash_counts_guard BEFORE INSERT OR UPDATE OR DELETE ON petty_cash_counts FOR EACH ROW EXECUTE FUNCTION petty_cash_count_guard();
--> statement-breakpoint
-- 9. Replenishment transfers (D-172, D-175): money goes into a fund's account only by a replenishment of that fund, one open at a
-- time, and a replenishment is released only for exactly the posted vouchers it covers.
CREATE FUNCTION petty_cash_transfer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fund record;
  covered numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.petty_cash_fund_id IS NULL THEN
      IF EXISTS (SELECT 1 FROM petty_cash_funds f WHERE f.bank_account_id = NEW.to_account_id AND f.status = 'ACTIVE') THEN
        RAISE EXCEPTION 'money goes into a petty cash fund only by a replenishment of that fund (default D-175)' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END IF;
    SELECT company_id, bank_account_id, status::text AS status INTO fund FROM petty_cash_funds WHERE id = NEW.petty_cash_fund_id;
    IF fund.company_id IS DISTINCT FROM NEW.company_id OR fund.bank_account_id <> NEW.to_account_id OR fund.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'a replenishment goes into the account of an active fund of its company (default D-172)' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM bank_transfers t WHERE t.petty_cash_fund_id = NEW.petty_cash_fund_id AND t.status IN ('DRAFT', 'SUBMITTED', 'APPROVED')) THEN
      RAISE EXCEPTION 'a fund has one open replenishment at a time (default D-172)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.petty_cash_fund_id IS DISTINCT FROM OLD.petty_cash_fund_id THEN
    RAISE EXCEPTION 'a transfer''s fund cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.petty_cash_fund_id IS NOT NULL AND NEW.status IN ('SUBMITTED', 'POSTED') AND NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT coalesce(sum(amount), 0) INTO covered FROM petty_cash_vouchers WHERE replenishment_transfer_id = NEW.id AND status = 'POSTED';
    IF covered <> NEW.amount THEN
      RAISE EXCEPTION 'replenishment %: its amount must equal the posted vouchers it covers (%)', coalesce(NEW.number, 'draft'), covered USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_transfers_petty_cash_guard BEFORE INSERT OR UPDATE ON bank_transfers FOR EACH ROW EXECUTE FUNCTION petty_cash_transfer_guard();
--> statement-breakpoint
-- 10. A fund's account is used only for petty cash (D-175): no supplier payments or bank entries on it.
CREATE FUNCTION petty_cash_account_use_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM petty_cash_funds f WHERE f.bank_account_id = NEW.bank_account_id AND f.status = 'ACTIVE') THEN
    RAISE EXCEPTION 'the account carries a petty cash fund and is used only for petty cash (default D-175)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER supplier_payments_petty_cash_guard BEFORE INSERT ON supplier_payments FOR EACH ROW EXECUTE FUNCTION petty_cash_account_use_guard();
--> statement-breakpoint
CREATE TRIGGER bank_entries_petty_cash_guard BEFORE INSERT ON bank_entries FOR EACH ROW EXECUTE FUNCTION petty_cash_account_use_guard();
--> statement-breakpoint
-- 11. Control lines (replaces the 0043 rule): a bank or cash account also takes PETTY_CASH vouchers (D-170, D-173), which are not a
-- manual voucher type; the GL account of an active fund takes only PETTY_CASH and BANK_TRANSFER vouchers and reversals (D-175).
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
  IF acc.control_kind::text = 'BANK' AND entry.reversal_of IS NULL AND entry.voucher_type NOT IN ('PETTY_CASH', 'BANK_TRANSFER')
     AND EXISTS (SELECT 1 FROM petty_cash_funds f JOIN bank_accounts b ON b.id = f.bank_account_id WHERE b.gl_account_id = NEW.account_id AND f.status = 'ACTIVE') THEN
    RAISE EXCEPTION 'account carries a petty cash fund and takes only petty cash vouchers and transfers (default D-175)' USING ERRCODE = 'check_violation';
  END IF;
  IF entry.reversal_of IS NOT NULL OR (acc.control_kind::text = 'AP' AND entry.voucher_type IN ('AP_INVOICE', 'PAYMENT'))
     OR (acc.control_kind::text = 'GRIR' AND entry.voucher_type IN ('GOODS_RECEIPT', 'AP_INVOICE'))
     OR (acc.control_kind::text = 'AR' AND entry.voucher_type IN ('AR_INVOICE', 'RECEIPT'))
     OR (acc.control_kind::text = 'BANK' AND entry.voucher_type IN ('PAYMENT', 'RECEIPT', 'BANK_TRANSFER', 'BANK_ENTRY', 'PETTY_CASH')) THEN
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
