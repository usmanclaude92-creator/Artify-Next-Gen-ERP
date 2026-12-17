-- Plan T-19g (docs/adr/0008-t19-banking-treasury-plan.md section 29, defaults D-188 to D-197): row-level security, grants and
-- integrity rules for bank facilities, their utilisation notes, guarantees and letters of credit (one table, bank_instruments) and
-- LC drawings. Records only: nothing here touches the ledger (D-188). Same model as 0037 to 0047. Not applied to any hosted database.
ALTER TABLE bank_facilities ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE facility_utilisation_notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_instruments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE lc_drawings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 1. Policies: the active company's rows only. Nothing is deleted by request handlers.
CREATE POLICY bank_facilities_read ON bank_facilities FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_facilities_insert ON bank_facilities FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'ACTIVE');
--> statement-breakpoint
CREATE POLICY bank_facilities_update ON bank_facilities FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND updated_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY facility_utilisation_notes_read ON facility_utilisation_notes FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY facility_utilisation_notes_insert ON facility_utilisation_notes FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY bank_instruments_read ON bank_instruments FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY bank_instruments_insert ON bank_instruments FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'DRAFT');
--> statement-breakpoint
CREATE POLICY bank_instruments_update ON bank_instruments FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY lc_drawings_read ON lc_drawings FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY lc_drawings_insert ON lc_drawings FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id() AND status = 'ACCEPTED');
--> statement-breakpoint
CREATE POLICY lc_drawings_update ON lc_drawings FOR UPDATE TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id)) WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
-- 2. Grants: utilisation notes are insert-only; the rest change only in the columns their workflow needs. No DELETE grant.
GRANT SELECT, INSERT ON bank_facilities, facility_utilisation_notes, bank_instruments, lc_drawings TO afe_app;
--> statement-breakpoint
GRANT UPDATE (name, bank_reference, limit_amount, expiry_date, margin_percent, rate_percent, collateral, bank_account_id, status, updated_by, updated_by_label, updated_at, closed_at, reason) ON bank_facilities TO afe_app;
--> statement-breakpoint
GRANT UPDATE (number, status, approval_request_id, amount, expiry_date, claim_expiry_date, bank_reference, amend_amount, amend_expiry_date, amend_reason, amend_request_id, amended_at, claim_amount, end_date, reason, approved_by, approved_by_label, issued_by, issued_by_label, issued_at, ended_by, ended_by_label, ended_at) ON bank_instruments TO afe_app;
--> statement-breakpoint
GRANT UPDATE (status, settled_date, settled_by, settled_by_label, reason) ON lc_drawings TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON bank_facilities, facility_utilisation_notes, bank_instruments, lc_drawings FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
-- 3. Helper: what the live guarantees and LCs of a facility use of its limit (D-190). A guarantee uses its amount; an LC its amount
-- plus tolerance (rounded down to 3 decimals) less its settled drawings, never below zero.
CREATE FUNCTION bank_facility_utilisation(p_facility uuid) RETURNS numeric LANGUAGE sql STABLE AS
  $$ SELECT coalesce(sum(CASE WHEN i.kind = 'GUARANTEE' THEN i.amount
            ELSE greatest(i.amount + trunc(i.amount * i.tolerance_percent / 100, 3)
              - coalesce((SELECT sum(d.amount) FROM lc_drawings d WHERE d.instrument_id = i.id AND d.status = 'SETTLED'), 0), 0) END), 0)
      FROM bank_instruments i WHERE i.facility_id = p_facility AND i.status IN ('APPROVED', 'ISSUED') $$;
--> statement-breakpoint
-- 4. Facilities (D-189): of a bank of the company, in its base currency; an overdraft may name an active bank account of that bank.
-- Code, bank, type, currency and start date never change; a change of limit or expiry gives a reason; CLOSED is final and needs a
-- reason and nothing open on the facility. Never deleted.
CREATE FUNCTION bank_facility_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bk record;
  acct record;
  base char(3);
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'facility %: facilities are never deleted; close it', OLD.code USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT company_id INTO bk FROM banks WHERE id = NEW.bank_id;
    SELECT base_currency INTO base FROM companies WHERE id = NEW.company_id;
    IF bk.company_id IS DISTINCT FROM NEW.company_id OR NEW.currency <> base THEN
      RAISE EXCEPTION 'a facility is with a bank of the company, in its base currency (defaults D-189, D-197)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'ACTIVE' OR NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a facility is set up active' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.code <> OLD.code OR NEW.bank_id <> OLD.bank_id
       OR NEW.facility_type <> OLD.facility_type OR NEW.currency <> OLD.currency OR NEW.start_date <> OLD.start_date OR NEW.created_by <> OLD.created_by THEN
      RAISE EXCEPTION 'facility %: its code, bank, type, currency and start date never change', OLD.code USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.status = 'CLOSED' THEN
      RAISE EXCEPTION 'facility % is closed; it never changes again', OLD.code USING ERRCODE = 'restrict_violation';
    END IF;
    IF (NEW.limit_amount <> OLD.limit_amount OR NEW.expiry_date <> OLD.expiry_date OR NEW.status <> OLD.status)
       AND length(trim(coalesce(NEW.reason, ''))) = 0 THEN
      RAISE EXCEPTION 'facility %: a change of limit, expiry or status gives a reason (default D-189)', OLD.code USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'CLOSED' THEN
      IF NEW.closed_at IS NULL OR EXISTS (SELECT 1 FROM bank_instruments i WHERE i.facility_id = NEW.id AND i.status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED')) THEN
        RAISE EXCEPTION 'facility %: it closes only with no guarantee or letter of credit open on it (default D-189)', OLD.code USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NEW.bank_account_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id) THEN
    SELECT company_id, bank_id, kind::text AS kind, status::text AS status INTO acct FROM bank_accounts WHERE id = NEW.bank_account_id;
    IF NEW.facility_type <> 'OVERDRAFT' OR acct.company_id IS DISTINCT FROM NEW.company_id OR acct.bank_id IS DISTINCT FROM NEW.bank_id
       OR acct.kind <> 'BANK' OR acct.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'facility %: only an overdraft names a bank account, an active one of the same bank (default D-189)', NEW.code USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_facilities_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_facilities FOR EACH ROW EXECUTE FUNCTION bank_facility_guard();
--> statement-breakpoint
-- 5. Utilisation notes (D-190): insert-only, for an active loan or revolving line of the company, dated no later than today.
CREATE FUNCTION facility_utilisation_note_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  f record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'facility utilisation notes are never changed or deleted; record a new one' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, facility_type::text AS facility_type, status::text AS status INTO f FROM bank_facilities WHERE id = NEW.facility_id;
  IF f.company_id IS DISTINCT FROM NEW.company_id OR f.status <> 'ACTIVE' OR f.facility_type NOT IN ('SHORT_TERM_LOAN', 'REVOLVING') THEN
    RAISE EXCEPTION 'utilisation is recorded by hand only for an active loan or revolving line of the company (default D-190)' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.as_of_date > current_date THEN
    RAISE EXCEPTION 'utilisation is not recorded for a future date' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER facility_utilisation_notes_guard BEFORE INSERT OR UPDATE OR DELETE ON facility_utilisation_notes FOR EACH ROW EXECUTE FUNCTION facility_utilisation_note_guard();
--> statement-breakpoint
-- 6. Guarantees and letters of credit (D-191 to D-195). Entered as drafts on an active facility of the right type; submitted with a
-- pending request of their type; APPROVED only with that request approved by someone other than the creator, with a number; ISSUED
-- with the bank's reference; ended by release, expiry (not before the effective expiry), claim (within the amount), closure or
-- cancellation with the dates, actors and reasons recorded. Final statuses stay final. Amount and expiry change only when an approved
-- amendment is applied. Never deleted.
CREATE FUNCTION bank_instrument_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  f record;
  req record;
  x record;
  req_type text;
  label text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'guarantees and letters of credit are never deleted; cancel one instead' USING ERRCODE = 'restrict_violation';
  END IF;
  req_type := CASE NEW.kind WHEN 'GUARANTEE' THEN 'bank_guarantee' ELSE 'letter_of_credit' END;
  label := coalesce(NEW.number, CASE NEW.kind WHEN 'GUARANTEE' THEN 'draft guarantee' ELSE 'draft letter of credit' END);
  IF TG_OP = 'INSERT' THEN
    SELECT company_id, facility_type::text AS facility_type, status::text AS status, currency INTO f FROM bank_facilities WHERE id = NEW.facility_id;
    IF f.company_id IS DISTINCT FROM NEW.company_id OR f.status <> 'ACTIVE' OR f.currency <> NEW.currency
       OR f.facility_type <> (CASE NEW.kind WHEN 'GUARANTEE' THEN 'GUARANTEE_LINE' ELSE 'LC_LINE' END)::text THEN
      RAISE EXCEPTION 'a guarantee is drawn on an active guarantee line, a letter of credit on an active LC line, of the company and in its currency (defaults D-191, D-193)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'DRAFT' OR NEW.number IS NOT NULL OR NEW.approval_request_id IS NOT NULL OR NEW.bank_reference IS NOT NULL
       OR NEW.amend_request_id IS NOT NULL OR NEW.amend_amount IS NOT NULL OR NEW.claim_amount IS NOT NULL OR NEW.end_date IS NOT NULL
       OR NEW.approved_by IS NOT NULL OR NEW.issued_by IS NOT NULL OR NEW.ended_by IS NOT NULL THEN
      RAISE EXCEPTION 'a guarantee or letter of credit is entered as a draft' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.customer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
      RAISE EXCEPTION 'the beneficiary customer belongs to the company' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.supplier_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM suppliers s WHERE s.id = NEW.supplier_id AND s.company_id = NEW.company_id AND s.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'a letter of credit is opened for an active supplier of the company (default D-193)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.purchase_order_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM purchase_orders p WHERE p.id = NEW.purchase_order_id AND p.company_id = NEW.company_id AND p.supplier_id = NEW.supplier_id) THEN
      RAISE EXCEPTION 'the purchase order is of the same supplier and company (default D-193)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.kind <> OLD.kind OR NEW.facility_id <> OLD.facility_id
     OR NEW.guarantee_type IS DISTINCT FROM OLD.guarantee_type OR NEW.beneficiary <> OLD.beneficiary OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id OR NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id OR NEW.purpose <> OLD.purpose
     OR NEW.currency <> OLD.currency OR NEW.tolerance_percent <> OLD.tolerance_percent OR NEW.issue_date <> OLD.issue_date
     OR NEW.latest_shipment_date IS DISTINCT FROM OLD.latest_shipment_date OR NEW.incoterm <> OLD.incoterm OR NEW.port <> OLD.port
     OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION '%: its details never change (amend the amount or expiry instead)', label USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('RELEASED', 'EXPIRED', 'CLAIMED', 'CLOSED', 'CANCELLED') THEN
    RAISE EXCEPTION '% is %; it never changes again', label, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.number IS DISTINCT FROM OLD.number AND NOT (OLD.number IS NULL AND NEW.status = 'APPROVED' AND OLD.status = 'SUBMITTED') THEN
    RAISE EXCEPTION '%: the number is given once, at approval (default D-197)', label USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.bank_reference IS DISTINCT FROM OLD.bank_reference AND NOT (NEW.status = 'ISSUED' AND OLD.status = 'APPROVED') THEN
    RAISE EXCEPTION '%: the bank reference is recorded once, when it is issued', label USING ERRCODE = 'restrict_violation';
  END IF;
  -- Amount and expiry: only when an approved amendment is applied to an issued instrument (D-192).
  IF NEW.amount <> OLD.amount OR NEW.expiry_date <> OLD.expiry_date OR NEW.claim_expiry_date IS DISTINCT FROM OLD.claim_expiry_date THEN
    SELECT status::text AS status INTO req FROM approval_requests WHERE id = OLD.amend_request_id;
    IF OLD.status <> 'ISSUED' OR NEW.status <> 'ISSUED' OR OLD.amend_request_id IS NULL OR req.status IS DISTINCT FROM 'APPROVED' OR NEW.amend_request_id IS NOT NULL
       OR NEW.amount <> coalesce(OLD.amend_amount, OLD.amount) OR NEW.expiry_date <> coalesce(OLD.amend_expiry_date, OLD.expiry_date) THEN
      RAISE EXCEPTION '%: the amount and expiry change only by an approved amendment (default D-192)', label USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- A pending amendment is opened with a pending request of the instrument's type, and closed by a decision.
  IF NEW.amend_request_id IS DISTINCT FROM OLD.amend_request_id THEN
    IF NEW.amend_request_id IS NOT NULL THEN
      SELECT * INTO req FROM approval_requests WHERE id = NEW.amend_request_id;
      IF OLD.amend_request_id IS NOT NULL OR OLD.status <> 'ISSUED' OR NEW.status <> 'ISSUED' OR req.status IS DISTINCT FROM 'PENDING' OR req.document_type <> req_type
         OR req.document_id <> NEW.id::text OR length(trim(coalesce(NEW.amend_reason, ''))) = 0 OR (NEW.amend_amount IS NULL AND NEW.amend_expiry_date IS NULL) THEN
        RAISE EXCEPTION '%: an amendment of an issued instrument has a reason and its own pending approval (default D-192)', label USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      SELECT status::text AS status INTO req FROM approval_requests WHERE id = OLD.amend_request_id;
      IF req.status = 'PENDING' THEN
        RAISE EXCEPTION '%: an amendment is closed only once its request is decided or cancelled', label USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSIF NEW.amend_amount IS DISTINCT FROM OLD.amend_amount OR NEW.amend_expiry_date IS DISTINCT FROM OLD.amend_expiry_date THEN
    RAISE EXCEPTION '%: a pending amendment does not change; cancel it and amend again', label USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  IF NOT (
    (OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'CANCELLED'))
    OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('DRAFT', 'APPROVED', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('ISSUED', 'CANCELLED'))
    OR (OLD.status = 'ISSUED' AND NEW.kind = 'GUARANTEE' AND NEW.status IN ('RELEASED', 'EXPIRED', 'CLAIMED'))
    OR (OLD.status = 'ISSUED' AND NEW.kind = 'LC' AND NEW.status IN ('CLOSED', 'EXPIRED', 'CANCELLED'))) THEN
    RAISE EXCEPTION '%: % cannot become %', label, lower(OLD.status::text), lower(NEW.status::text) USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.amend_request_id IS NOT NULL AND NEW.amend_request_id IS NOT NULL THEN
    RAISE EXCEPTION '%: decide or cancel the pending amendment first', label USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'SUBMITTED' THEN
    SELECT * INTO req FROM approval_requests WHERE id = NEW.approval_request_id;
    IF req.status IS DISTINCT FROM 'PENDING' OR req.document_type <> req_type OR req.document_id <> NEW.id::text OR req.amount <> NEW.amount THEN
      RAISE EXCEPTION '%: it is submitted with one pending request of its type on its amount', label USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'DRAFT' THEN
    IF NEW.approval_request_id IS NOT NULL THEN
      RAISE EXCEPTION '%: a rejected instrument returns to draft without its request', label USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'APPROVED' THEN
    SELECT * INTO req FROM approval_requests WHERE id = NEW.approval_request_id;
    IF req.status IS DISTINCT FROM 'APPROVED' OR req.document_type <> req_type OR req.document_id <> NEW.id::text OR req.amount <> NEW.amount
       OR req.decided_by IS NULL OR req.decided_by = NEW.created_by OR NEW.approved_by IS DISTINCT FROM req.decided_by OR NEW.number IS NULL THEN
      RAISE EXCEPTION '%: approved only through its own request, by someone other than its creator, with a number (defaults D-191, D-195)', label USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'ISSUED' THEN
    IF length(trim(coalesce(NEW.bank_reference, ''))) = 0 OR NEW.issued_by IS NULL OR NEW.issued_at IS NULL THEN
      RAISE EXCEPTION '%: it is issued with the bank''s reference, recording who issued it', label USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'CANCELLED' THEN
    IF length(trim(coalesce(NEW.reason, ''))) = 0 THEN
      RAISE EXCEPTION '%: say why it is cancelled', label USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.kind = 'LC' AND EXISTS (SELECT 1 FROM lc_drawings d WHERE d.instrument_id = NEW.id AND d.status <> 'CANCELLED') THEN
      RAISE EXCEPTION '%: a letter of credit with drawings is closed, not cancelled (default D-194)', label USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- RELEASED, EXPIRED, CLAIMED, CLOSED.
  IF NEW.end_date IS NULL OR NEW.end_date > current_date OR NEW.ended_by IS NULL OR NEW.ended_at IS NULL THEN
    RAISE EXCEPTION '%: its end records the date (not in the future) and who recorded it', label USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.kind = 'LC' AND EXISTS (SELECT 1 FROM lc_drawings d WHERE d.instrument_id = NEW.id AND d.status = 'ACCEPTED') THEN
    RAISE EXCEPTION '%: settle or cancel its accepted drawings first (default D-194)', label USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'EXPIRED' AND NEW.end_date < coalesce(NEW.claim_expiry_date, NEW.expiry_date) THEN
    RAISE EXCEPTION '%: it expires on or after %', label, coalesce(NEW.claim_expiry_date, NEW.expiry_date) USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'CLAIMED' AND (NEW.claim_amount IS NULL OR NEW.claim_amount <= 0 OR NEW.claim_amount > NEW.amount OR length(trim(coalesce(NEW.reason, ''))) = 0) THEN
    RAISE EXCEPTION '%: a claim records an amount within the guarantee and a note (default D-192)', label USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'CLAIMED' AND NEW.claim_amount IS NOT NULL THEN
    RAISE EXCEPTION '%: only a claimed guarantee has a claim amount', label USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'CLOSED' AND length(trim(coalesce(NEW.reason, ''))) = 0 THEN
    SELECT coalesce(sum(d.amount), 0) AS drawn INTO x FROM lc_drawings d WHERE d.instrument_id = NEW.id AND d.status = 'SETTLED';
    IF x.drawn < NEW.amount THEN
      RAISE EXCEPTION '%: a letter of credit not fully drawn is closed only with a reason (default D-194)', label USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_instruments_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_instruments FOR EACH ROW EXECUTE FUNCTION bank_instrument_guard();
--> statement-breakpoint
-- 7. LC drawings (D-194): accepted on an issued LC of the company, not in the future, linked (optionally) to a posted invoice of the
-- LC's supplier; all drawings not cancelled stay within the LC amount plus tolerance. ACCEPTED -> SETTLED (date, who) or CANCELLED
-- (reason); then final. Never deleted.
CREATE FUNCTION lc_drawing_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  lc record;
  drawn numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'LC drawings are never deleted; cancel one instead' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT company_id, kind::text AS kind, status::text AS status, amount, tolerance_percent, supplier_id INTO lc FROM bank_instruments WHERE id = NEW.instrument_id;
    IF lc.company_id IS DISTINCT FROM NEW.company_id OR lc.kind <> 'LC' OR lc.status <> 'ISSUED' THEN
      RAISE EXCEPTION 'a drawing is accepted only on an opened letter of credit of the company (default D-194)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'ACCEPTED' OR NEW.settled_date IS NOT NULL OR NEW.settled_by IS NOT NULL OR NEW.drawing_date > current_date THEN
      RAISE EXCEPTION 'a drawing is entered accepted, dated no later than today' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.supplier_invoice_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM supplier_invoices s WHERE s.id = NEW.supplier_invoice_id AND s.company_id = NEW.company_id AND s.supplier_id = lc.supplier_id AND s.status = 'POSTED') THEN
      RAISE EXCEPTION 'a drawing names a posted invoice of the LC''s supplier (default D-194)' USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(d.amount), 0) INTO drawn FROM lc_drawings d WHERE d.instrument_id = NEW.instrument_id AND d.status <> 'CANCELLED';
    IF drawn + NEW.amount > lc.amount + trunc(lc.amount * lc.tolerance_percent / 100, 3) THEN
      RAISE EXCEPTION 'drawings on a letter of credit stay within its amount plus tolerance (default D-194)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.instrument_id <> OLD.instrument_id OR NEW.drawing_date <> OLD.drawing_date
     OR NEW.amount <> OLD.amount OR NEW.reference <> OLD.reference OR NEW.supplier_invoice_id IS DISTINCT FROM OLD.supplier_invoice_id OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'an LC drawing''s details never change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'ACCEPTED' THEN
    RAISE EXCEPTION 'an LC drawing that is % never changes again', lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'SETTLED' AND (NEW.settled_date IS NULL OR NEW.settled_date > current_date OR NEW.settled_date < NEW.drawing_date OR NEW.settled_by IS NULL) THEN
    RAISE EXCEPTION 'a settled drawing records the date (from the drawing date to today) and who recorded it' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'CANCELLED' AND length(trim(coalesce(NEW.reason, ''))) = 0 THEN
    RAISE EXCEPTION 'say why the drawing is cancelled' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'ACCEPTED' AND (NEW.settled_date IS NOT NULL OR NEW.settled_by IS NOT NULL) THEN
    RAISE EXCEPTION 'an accepted drawing is not yet settled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER lc_drawings_guard BEFORE INSERT OR UPDATE OR DELETE ON lc_drawings FOR EACH ROW EXECUTE FUNCTION lc_drawing_guard();
--> statement-breakpoint
-- 8. The limit (D-195): at commit, live guarantees and LCs never use more than their facility's limit, however the rows changed.
CREATE FUNCTION bank_facility_limit_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fid uuid;
  f record;
BEGIN
  IF TG_TABLE_NAME = 'bank_facilities' THEN
    fid := NEW.id;
  ELSIF TG_TABLE_NAME = 'lc_drawings' THEN
    SELECT facility_id INTO fid FROM bank_instruments WHERE id = NEW.instrument_id;
  ELSE
    fid := NEW.facility_id;
  END IF;
  SELECT code, limit_amount, facility_type::text AS facility_type INTO f FROM bank_facilities WHERE id = fid;
  IF f.facility_type IN ('GUARANTEE_LINE', 'LC_LINE') AND bank_facility_utilisation(fid) > f.limit_amount THEN
    RAISE EXCEPTION 'facility %: live guarantees and letters of credit would use more than its limit of % (default D-195)', f.code, f.limit_amount USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bank_facilities_limit_check AFTER INSERT OR UPDATE ON bank_facilities DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank_facility_limit_check();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bank_instruments_limit_check AFTER INSERT OR UPDATE ON bank_instruments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank_facility_limit_check();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER lc_drawings_limit_check AFTER INSERT OR UPDATE ON lc_drawings DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank_facility_limit_check();
