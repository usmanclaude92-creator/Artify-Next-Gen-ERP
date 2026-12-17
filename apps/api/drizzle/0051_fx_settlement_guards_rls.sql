-- Plan T-19i (docs/adr/0008-t19-banking-treasury-plan.md sections 33 and 34, defaults D-208 to D-217): realised exchange differences
-- on payments to suppliers and receipts from customers kept in a foreign currency, through base-currency bank accounts. Replaces the
-- guards that kept supplier payments and customer receipts in the base currency and adds the checks that the base amounts released
-- from an open item add up to its booked base amount. No new table, so no change to row-level security. Not applied to any hosted
-- database.

-- 1. Grants: a payment line records its base amount once (the other new columns are written at insert only).
GRANT UPDATE (base_amount) ON payment_allocations TO afe_app;
--> statement-breakpoint

-- 2. Supplier payments (replaces the 0041 rule).
CREATE OR REPLACE FUNCTION treasury_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bank record;
  sup record;
  req record;
  total numeric;
  changed text;
  base_cur text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supplier payment %: payments are never deleted; cancel or reverse it', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT company_id, status::text AS status, trim(currency) AS currency INTO bank FROM bank_accounts WHERE id = NEW.bank_account_id;
  SELECT company_id, trim(currency) AS currency INTO sup FROM suppliers WHERE id = NEW.supplier_id;
  SELECT trim(base_currency) INTO base_cur FROM companies WHERE id = NEW.company_id;
  IF TG_OP = 'INSERT' THEN
    IF bank.company_id IS DISTINCT FROM NEW.company_id OR bank.status <> 'ACTIVE' OR bank.currency <> trim(NEW.currency) OR sup.company_id IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'a payment is made to a supplier of its company from an active bank account of the company in the account''s currency' USING ERRCODE = 'check_violation';
    END IF;
    -- T-19i (D-208 to D-210): the bank leg is in the base currency; a foreign payment is for a supplier kept in that currency, at
    -- its stored rate, and the bank leg is the foreign amount at that rate; a base payment is for a base-currency supplier.
    IF NEW.foreign_currency IS NULL THEN
      IF sup.currency IS DISTINCT FROM base_cur OR trim(NEW.currency) <> base_cur THEN
        RAISE EXCEPTION 'a payment in % is made to a supplier kept in %', base_cur, base_cur USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      IF trim(NEW.currency) <> base_cur OR trim(NEW.foreign_currency) = base_cur OR sup.currency IS DISTINCT FROM trim(NEW.foreign_currency)
         OR abs(NEW.amount - NEW.foreign_amount * NEW.exchange_rate) > 0.0051 THEN
        RAISE EXCEPTION 'a foreign-currency payment is made from a % account to a supplier kept in its currency, for the foreign amount at its rate (default D-209, D-210)', base_cur USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW.number IS NOT NULL OR NEW.approval_request_id IS NOT NULL OR NEW.journal_id IS NOT NULL OR NEW.posted_by IS NOT NULL OR NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'a new payment is a draft with no number, approval or journal' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by OR NEW.supplier_id <> OLD.supplier_id
     OR NEW.bank_account_id <> OLD.bank_account_id OR NEW.currency <> OLD.currency OR NEW.amount <> OLD.amount
     OR NEW.foreign_currency IS DISTINCT FROM OLD.foreign_currency OR NEW.foreign_amount IS DISTINCT FROM OLD.foreign_amount OR NEW.exchange_rate <> OLD.exchange_rate THEN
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
  IF NEW.status IN ('SUBMITTED', 'APPROVED', 'POSTED') AND total <> coalesce(NEW.foreign_amount, NEW.amount) THEN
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
    IF EXISTS (SELECT 1 FROM payment_allocations WHERE payment_id = NEW.id AND released_at IS NULL AND base_amount IS NULL) THEN
      RAISE EXCEPTION 'supplier payment %: each line records the base amount it releases before the payment is released', NEW.number USING ERRCODE = 'check_violation';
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

-- 3. Payment lines (replaces the 0037 rule).
CREATE OR REPLACE FUNCTION treasury_payment_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pay record;
  item record;
  pay_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a payment line is never deleted; cancel or reverse its payment' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT status::text AS status, company_id, supplier_id, coalesce(trim(foreign_currency), trim(currency)) AS currency INTO pay FROM supplier_payments WHERE id = NEW.payment_id;
    SELECT status::text AS status, company_id, supplier_id, trim(currency) AS currency, amount INTO item FROM ap_open_items WHERE id = NEW.open_item_id;
    IF pay.status IS DISTINCT FROM 'DRAFT' OR item.status IS DISTINCT FROM 'OPEN' OR pay.company_id <> NEW.company_id OR item.company_id <> NEW.company_id
       OR pay.supplier_id <> item.supplier_id OR pay.currency <> item.currency OR sign(NEW.amount) <> sign(item.amount) THEN
      RAISE EXCEPTION 'a payment line settles an open item of the payment''s supplier and currency, with the item''s sign' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- T-19i (D-211): the base amount a line releases is recorded once, while its payment is approved and before it is released.
  IF OLD.released_at IS NULL AND NEW.released_at IS NULL AND OLD.base_amount IS NULL AND NEW.base_amount IS NOT NULL
     AND to_jsonb(NEW) - 'base_amount' = to_jsonb(OLD) - 'base_amount' THEN
    SELECT status::text INTO pay_status FROM supplier_payments WHERE id = NEW.payment_id;
    IF pay_status IS DISTINCT FROM 'APPROVED' OR sign(NEW.base_amount) <> sign(NEW.amount) THEN
      RAISE EXCEPTION 'a payment line records its base amount once, with its sign, while its payment is approved' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR to_jsonb(NEW) - 'released_at' IS DISTINCT FROM to_jsonb(OLD) - 'released_at' THEN
    RAISE EXCEPTION 'a payment line is only released, once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 4. AP open items (replaces the 0037 rule).
CREATE OR REPLACE FUNCTION p2p_open_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  settled numeric;
  settled_base numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.settled_amount <> 0 OR NEW.status <> 'OPEN' THEN
      RAISE EXCEPTION 'an AP open item is opened with nothing settled' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'REVERSED' OR to_jsonb(NEW) - 'status' - 'settled_amount' IS DISTINCT FROM to_jsonb(OLD) - 'status' - 'settled_amount' THEN
    RAISE EXCEPTION 'an AP open item changes only by payment or reversal' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT coalesce(sum(pa.amount), 0) INTO settled FROM payment_allocations pa JOIN supplier_payments sp ON sp.id = pa.payment_id
   WHERE pa.open_item_id = NEW.id AND pa.released_at IS NULL AND sp.status = 'POSTED';
  IF NEW.settled_amount <> settled THEN
    RAISE EXCEPTION 'an AP open item''s settled amount must equal the posted payment lines in force' USING ERRCODE = 'check_violation';
  END IF;
  -- T-19i (D-211, D-216): once fully settled, the lines in force released exactly the item's booked base amount.
  IF NEW.status = 'CLOSED' THEN
    SELECT coalesce(sum(coalesce(pa.base_amount, pa.amount)), 0) INTO settled_base FROM payment_allocations pa JOIN supplier_payments sp ON sp.id = pa.payment_id
     WHERE pa.open_item_id = NEW.id AND pa.released_at IS NULL AND sp.status = 'POSTED';
    IF settled_base <> NEW.base_amount THEN
      RAISE EXCEPTION 'an AP open item is closed only when its payments released exactly its booked base amount' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status = 'REVERSED' AND (OLD.status <> 'OPEN' OR NEW.settled_amount <> 0) THEN
    RAISE EXCEPTION 'an AP open item is reversed only while open and unpaid' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status <> 'REVERSED' AND (NEW.status = 'CLOSED') <> (NEW.settled_amount = NEW.amount) THEN
    RAISE EXCEPTION 'an AP open item is closed exactly when it is fully settled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 5. Customer receipts (replaces the 0037 rule); credit notes keep the base-currency-only rule of 0035.
DROP TRIGGER customer_receipts_base_currency ON customer_receipts;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION o2c_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acc record;
  changed text;
  allocated numeric;
  base_cur text;
  cust_cur text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'customer receipt % is %; it cannot be deleted', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT company_id, account_class::text AS account_class, is_reconcilable, is_active, control_kind::text AS control_kind INTO acc FROM gl_accounts WHERE id = NEW.bank_account_id;
  IF acc.company_id IS DISTINCT FROM NEW.company_id OR acc.account_class <> 'ASSET' OR NOT acc.is_reconcilable OR NOT acc.is_active
     OR (acc.control_kind IS NOT NULL AND NOT (acc.control_kind = 'BANK' AND EXISTS (SELECT 1 FROM bank_accounts b WHERE b.gl_account_id = NEW.bank_account_id AND b.company_id = NEW.company_id AND b.status = 'ACTIVE'))) THEN
    RAISE EXCEPTION 'a receipt is received into an active bank or cash account of its company' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- T-19i (D-208 to D-212): replaces the base-currency-only rule of 0035 for receipts (credit notes keep it): a receipt is received
    -- in the base currency; from a customer kept in a foreign currency it carries the foreign amount, the stored rate and the plan
    -- that allocates it in full, and its bank leg is the foreign amount at that rate.
    SELECT trim(base_currency) INTO base_cur FROM companies WHERE id = NEW.company_id;
    SELECT trim(currency) INTO cust_cur FROM customers WHERE id = NEW.customer_id;
    IF trim(NEW.currency) <> base_cur THEN
      RAISE EXCEPTION 'a receipt is received in %', base_cur USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.foreign_currency IS NULL THEN
      IF cust_cur IS DISTINCT FROM base_cur THEN
        RAISE EXCEPTION 'a receipt from a customer kept in % carries its foreign amount and rate (default D-209)', cust_cur USING ERRCODE = 'check_violation';
      END IF;
    ELSIF trim(NEW.foreign_currency) = base_cur OR trim(NEW.foreign_currency) IS DISTINCT FROM cust_cur OR NEW.planned_allocations IS NULL
       OR abs(NEW.amount - NEW.foreign_amount * NEW.exchange_rate) > 0.0051 THEN
      RAISE EXCEPTION 'a foreign-currency receipt is from a customer kept in its currency, for the foreign amount at its rate, with its allocation plan (default D-209, D-212)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.number IS NOT NULL OR NEW.allocated_amount <> 0 THEN
      RAISE EXCEPTION 'a new receipt is a draft with no number and nothing allocated' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_by <> OLD.created_by OR NEW.customer_id <> OLD.customer_id
     OR NEW.foreign_currency IS DISTINCT FROM OLD.foreign_currency OR NEW.foreign_amount IS DISTINCT FROM OLD.foreign_amount OR NEW.exchange_rate <> OLD.exchange_rate
     OR NEW.planned_allocations IS DISTINCT FROM OLD.planned_allocations
     OR (OLD.foreign_amount IS NOT NULL AND (NEW.amount <> OLD.amount OR NEW.receipt_date <> OLD.receipt_date)) THEN
    RAISE EXCEPTION 'customer receipt %: the company, customer, creator and a foreign receipt''s amount, date and rate cannot change', coalesce(OLD.number, 'draft') USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NOT NULL AND NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'customer receipt %: its number cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.number IS NULL AND NEW.number IS NOT NULL AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'POSTED') THEN
    RAISE EXCEPTION 'a receipt number is allocated only when the receipt posts' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('REVERSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'customer receipt % is %; it cannot change', coalesce(OLD.number, 'draft'), lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'POSTED' THEN
    IF NEW.status NOT IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'customer receipt % is posted; reverse it instead', OLD.number USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT string_agg(key, ', ') INTO changed FROM jsonb_each(to_jsonb(NEW)) WHERE key NOT IN ('status', 'reversal_journal_id', 'allocated_amount') AND value IS DISTINCT FROM to_jsonb(OLD)->key;
    IF changed IS NOT NULL THEN
      RAISE EXCEPTION 'customer receipt % is posted; % cannot change', OLD.number, changed USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status = 'REVERSED' AND (NEW.reversal_journal_id IS NULL OR NEW.allocated_amount <> 0) THEN
      RAISE EXCEPTION 'customer receipt % is reversed by a reversal journal, after its allocations are released', OLD.number USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.allocated_amount <> 0 THEN
    RAISE EXCEPTION 'only a posted receipt can be allocated' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO allocated FROM receipt_allocations WHERE receipt_id = NEW.id AND released_at IS NULL;
  IF NEW.allocated_amount <> allocated THEN
    RAISE EXCEPTION 'customer receipt %: the allocated amount must equal its allocations in force', coalesce(NEW.number, 'draft') USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'POSTED' AND (NEW.journal_id IS NULL OR NEW.number IS NULL) THEN
    RAISE EXCEPTION 'a customer receipt cannot be posted without its number and journal' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 6. A foreign-currency receipt is allocated in full by the time its transaction commits (D-212).
CREATE FUNCTION o2c_foreign_receipt_allocated() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r record;
BEGIN
  SELECT status::text AS status, foreign_amount, allocated_amount, number INTO r FROM customer_receipts WHERE id = NEW.id;
  IF r.status = 'POSTED' AND r.foreign_amount IS NOT NULL AND r.allocated_amount <> r.foreign_amount THEN
    RAISE EXCEPTION 'customer receipt %: a foreign-currency receipt is allocated in full (default D-212)', r.number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER customer_receipts_foreign_allocated AFTER INSERT OR UPDATE ON customer_receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION o2c_foreign_receipt_allocated();
--> statement-breakpoint

-- 7. Receipt allocations (replaces the 0027 rule): the allocation and its item are in the same currency.
CREATE OR REPLACE FUNCTION o2c_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  src record;
  item record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an allocation is never deleted; reverse its receipt or credit note to release it' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.receipt_id IS NOT NULL THEN
      SELECT status::text AS status, company_id, customer_id, coalesce(trim(foreign_currency), trim(currency)) AS currency INTO src FROM customer_receipts WHERE id = NEW.receipt_id;
    ELSE
      SELECT status::text AS status, company_id, customer_id, trim(currency) AS currency INTO src FROM customer_credit_notes WHERE id = NEW.credit_note_id;
    END IF;
    SELECT status, company_id, customer_id, trim(currency) AS currency INTO item FROM ar_open_items WHERE id = NEW.open_item_id;
    IF src.status IS DISTINCT FROM 'POSTED' OR item.status IS DISTINCT FROM 'OPEN' OR src.company_id <> NEW.company_id OR item.company_id <> NEW.company_id OR src.customer_id <> item.customer_id OR src.currency <> item.currency THEN
      RAISE EXCEPTION 'a receipt or credit note is allocated only when posted, to an open item of the same customer and company' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR to_jsonb(NEW) - 'released_at' IS DISTINCT FROM to_jsonb(OLD) - 'released_at' THEN
    RAISE EXCEPTION 'an allocation is only released, once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 8. AR open items (replaces the 0035 rule).
CREATE OR REPLACE FUNCTION o2c_open_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv record;
  settled numeric;
  settled_base numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT status, company_id, customer_id, currency, gross_total, base_gross INTO inv FROM customer_invoices WHERE id = NEW.invoice_id;
    IF inv.status IS DISTINCT FROM 'POSTED' OR inv.company_id <> NEW.company_id OR inv.customer_id <> NEW.customer_id OR trim(inv.currency) <> trim(NEW.currency)
       OR inv.gross_total <> NEW.amount OR NEW.base_amount <> coalesce(inv.base_gross, inv.gross_total) OR NEW.settled_amount <> 0 THEN
      RAISE EXCEPTION 'an AR open item is opened for a posted invoice, with its customer, currency and gross' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'REVERSED' OR to_jsonb(NEW) - 'status' - 'settled_amount' IS DISTINCT FROM to_jsonb(OLD) - 'status' - 'settled_amount' THEN
    RAISE EXCEPTION 'an AR open item changes only by settlement or reversal' USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO settled FROM receipt_allocations WHERE open_item_id = NEW.id AND released_at IS NULL;
  IF NEW.settled_amount <> settled THEN
    RAISE EXCEPTION 'an AR open item''s settled amount must equal the allocations in force' USING ERRCODE = 'check_violation';
  END IF;
  -- T-19i (D-211, D-216): once fully settled, the allocations in force released exactly the item's booked base amount.
  IF NEW.status = 'CLOSED' THEN
    SELECT coalesce(sum(coalesce(base_amount, amount)), 0) INTO settled_base FROM receipt_allocations WHERE open_item_id = NEW.id AND released_at IS NULL;
    IF settled_base <> NEW.base_amount THEN
      RAISE EXCEPTION 'an AR open item is closed only when its allocations released exactly its booked base amount' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status = 'REVERSED' AND (OLD.status <> 'OPEN' OR NEW.settled_amount <> 0) THEN
    RAISE EXCEPTION 'an AR open item is reversed only while open and unsettled' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status <> 'REVERSED' AND (NEW.status = 'CLOSED') <> (NEW.settled_amount = NEW.amount) THEN
    RAISE EXCEPTION 'an AR open item is closed exactly when it is fully settled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- A transfer names a bank account of its supplier in the supplier's currency (T-19i: for a foreign supplier, the foreign currency).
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
  IF NEW.supplier_bank_account_id IS NULL OR sba.company_id IS DISTINCT FROM NEW.company_id OR sba.supplier_id <> NEW.supplier_id OR sba.currency <> trim(coalesce(NEW.foreign_currency, NEW.currency)) THEN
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
