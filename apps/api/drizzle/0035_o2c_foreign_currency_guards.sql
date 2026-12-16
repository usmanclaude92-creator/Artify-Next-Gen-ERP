-- Plan T-18h (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-124 to D-128): foreign-currency sales. Grants for the rate columns
-- of drafts, the currency and rate rules of sales documents, base-currency-only receipts and credit notes, and the FX revaluation of
-- AR control accounts kept in a foreign currency. Not applied to any hosted database.

-- 1. A draft order, quotation or invoice is repriced with its rate; after the draft the rate is fixed.
GRANT UPDATE (exchange_rate, base_gross_total) ON sales_orders, sales_quotations TO afe_app;
--> statement-breakpoint
GRANT UPDATE (exchange_rate, base_gross) ON customer_invoices TO afe_app;
--> statement-breakpoint

-- 2. A sales document is in its customer's currency (D-124); in the base currency its rate is 1 and its base gross is its gross; in a
-- foreign currency it carries a positive rate and a base gross (D-125, D-126). After the draft neither changes.
CREATE FUNCTION o2c_document_currency_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  base_currency text;
  customer_currency text;
  base_gross numeric;
  old_base numeric;
BEGIN
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = NEW.company_id;
  SELECT trim(currency) INTO customer_currency FROM customers WHERE id = NEW.customer_id;
  IF trim(NEW.currency) IS DISTINCT FROM customer_currency THEN
    RAISE EXCEPTION 'a sales document is in its customer''s currency (%)', customer_currency USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'customer_invoices' THEN
    base_gross := NEW.base_gross;
  ELSE
    base_gross := NEW.base_gross_total;
  END IF;
  IF trim(NEW.currency) = base_currency AND (NEW.exchange_rate <> 1 OR (base_gross IS NOT NULL AND base_gross <> NEW.gross_total)) THEN
    RAISE EXCEPTION 'a document in the base currency has the rate 1' USING ERRCODE = 'check_violation';
  END IF;
  IF trim(NEW.currency) <> base_currency AND (NEW.exchange_rate <= 0 OR base_gross IS NULL) THEN
    RAISE EXCEPTION 'a document in % needs its exchange rate and base gross', trim(NEW.currency) USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status::text <> 'DRAFT' THEN
    IF TG_TABLE_NAME = 'customer_invoices' THEN old_base := OLD.base_gross; ELSE old_base := OLD.base_gross_total; END IF;
    IF NEW.exchange_rate <> OLD.exchange_rate OR base_gross IS DISTINCT FROM old_base THEN
      RAISE EXCEPTION 'the rate of a document is fixed once it leaves the draft' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_orders_currency_guard BEFORE INSERT OR UPDATE ON sales_orders FOR EACH ROW EXECUTE FUNCTION o2c_document_currency_guard();
--> statement-breakpoint
CREATE TRIGGER sales_quotations_currency_guard BEFORE INSERT OR UPDATE ON sales_quotations FOR EACH ROW EXECUTE FUNCTION o2c_document_currency_guard();
--> statement-breakpoint
CREATE TRIGGER customer_invoices_currency_guard BEFORE INSERT OR UPDATE ON customer_invoices FOR EACH ROW EXECUTE FUNCTION o2c_document_currency_guard();
--> statement-breakpoint

-- 3. Receipts and credit notes stay in the base currency and for base-currency customers until the owner sets the realised FX rules
-- (default D-127, the most conservative).
CREATE FUNCTION o2c_base_currency_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  base_currency text;
BEGIN
  SELECT trim(c.base_currency) INTO base_currency FROM companies c WHERE c.id = NEW.company_id;
  IF trim(NEW.currency) <> base_currency OR (SELECT trim(currency) FROM customers WHERE id = NEW.customer_id) <> base_currency THEN
    RAISE EXCEPTION 'receipts and credit notes are kept in % for customers in % only (default D-127)', base_currency, base_currency USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER customer_receipts_base_currency BEFORE INSERT ON customer_receipts FOR EACH ROW EXECUTE FUNCTION o2c_base_currency_only_guard();
--> statement-breakpoint
CREATE TRIGGER customer_credit_notes_base_currency BEFORE INSERT ON customer_credit_notes FOR EACH ROW EXECUTE FUNCTION o2c_base_currency_only_guard();
--> statement-breakpoint

-- 4. Control accounts (0025 kept): besides AP, the system FX revaluation (FXR-) may post a base-currency-only line to an AR control
-- account kept in a foreign currency (D-128).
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
  IF entry.reversal_of IS NOT NULL OR (acc.control_kind::text = 'AP' AND entry.voucher_type = 'AP_INVOICE')
     OR (acc.control_kind::text = 'GRIR' AND entry.voucher_type IN ('GOODS_RECEIPT', 'AP_INVOICE'))
     OR (acc.control_kind::text = 'AR' AND entry.voucher_type IN ('AR_INVOICE', 'RECEIPT')) THEN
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

--> statement-breakpoint

-- 5. Open items (0025 kept): a foreign invoice's item carries its gross in the currency and its base gross at the invoice's rate (D-126).
CREATE OR REPLACE FUNCTION o2c_open_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv record;
  settled numeric;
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

-- 6. Quotation and credit-release approvals are decided in the base currency (D-125): the approved request is for the base gross.
CREATE OR REPLACE FUNCTION o2c_quotation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  req record;
  so record;
BEGIN
  IF OLD.status IN ('CONVERTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'sales quotation % is %; it cannot change', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.created_by <> OLD.created_by OR NEW.currency <> OLD.currency THEN
    RAISE EXCEPTION 'the company, number, currency and creator of sales quotation % cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.customer_id <> OLD.customer_id OR NEW.quote_date <> OLD.quote_date OR NEW.valid_until <> OLD.valid_until
     OR NEW.net_total <> OLD.net_total OR NEW.vat_total <> OLD.vat_total OR NEW.gross_total <> OLD.gross_total OR NEW.max_discount_percent <> OLD.max_discount_percent) THEN
    RAISE EXCEPTION 'sales quotation % is no longer a draft; its customer, dates and amounts cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'DRAFT' AND NEW.status IN ('SUBMITTED', 'CANCELLED'))
    OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('APPROVED', 'DRAFT', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('CONVERTED', 'CANCELLED'))) THEN
    RAISE EXCEPTION 'sales quotation % cannot move from % to %', OLD.number, OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'APPROVED' AND OLD.status = 'SUBMITTED' THEN
    SELECT document_type, document_id, status, amount, decided_by INTO req FROM approval_requests WHERE id = NEW.approval_request_id;
    IF req.status IS DISTINCT FROM 'APPROVED' OR req.document_type <> 'sales_quotation' OR req.document_id <> NEW.id::text
       OR req.amount <> coalesce(NEW.base_gross_total, NEW.gross_total) OR req.decided_by IS NULL OR req.decided_by = NEW.created_by THEN
      RAISE EXCEPTION 'sales quotation % is approved only by an approved request for %, decided by someone other than its creator', OLD.number, NEW.gross_total USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF NEW.status = 'CONVERTED' THEN
    SELECT company_id, customer_id, order_date, gross_total INTO so FROM sales_orders WHERE id = NEW.order_id;
    IF so.company_id IS DISTINCT FROM NEW.company_id OR so.customer_id IS DISTINCT FROM NEW.customer_id THEN
      RAISE EXCEPTION 'sales quotation % can only be converted into a sales order of its own company and customer', OLD.number USING ERRCODE = 'check_violation';
    END IF;
    IF so.order_date > NEW.valid_until THEN
      RAISE EXCEPTION 'sales quotation % expired on %; it cannot be converted', OLD.number, NEW.valid_until USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION o2c_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  req record;
BEGIN
  IF OLD.status IN ('CLOSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'sales order % is %; it cannot change', OLD.number, lower(OLD.status::text) USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'the company, number and creator of sales order % cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.customer_id <> OLD.customer_id OR NEW.currency <> OLD.currency OR NEW.order_date <> OLD.order_date
     OR NEW.net_total <> OLD.net_total OR NEW.vat_total <> OLD.vat_total OR NEW.gross_total <> OLD.gross_total) THEN
    RAISE EXCEPTION 'sales order % is no longer a draft; its customer, date and amounts cannot change', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'DRAFT' AND NEW.status IN ('APPROVED', 'ON_CREDIT_HOLD', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('RELEASED', 'ON_CREDIT_HOLD', 'CANCELLED'))
    OR (OLD.status = 'ON_CREDIT_HOLD' AND NEW.status IN ('RELEASED', 'DRAFT', 'CANCELLED'))
    OR (OLD.status = 'RELEASED' AND NEW.status IN ('CLOSED', 'CANCELLED'))) THEN
    RAISE EXCEPTION 'sales order % cannot move from % to %', OLD.number, OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'ON_CREDIT_HOLD' AND NEW.status = 'RELEASED' THEN
    SELECT document_type, document_id, status, amount, decided_by INTO req FROM approval_requests WHERE id = NEW.credit_request_id;
    IF req.status IS DISTINCT FROM 'APPROVED' OR req.document_type <> 'sales_order_credit_release' OR req.document_id <> NEW.id::text
       OR req.amount <> coalesce(NEW.base_gross_total, NEW.gross_total) OR req.decided_by IS NULL OR req.decided_by = NEW.created_by THEN
      RAISE EXCEPTION 'sales order % is on credit hold; it is released only by an approved credit release for %', OLD.number, NEW.gross_total USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
