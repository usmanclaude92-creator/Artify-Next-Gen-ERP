CREATE TYPE "public"."facility_status" AS ENUM('ACTIVE', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."facility_type" AS ENUM('OVERDRAFT', 'GUARANTEE_LINE', 'LC_LINE', 'SHORT_TERM_LOAN', 'REVOLVING');--> statement-breakpoint
CREATE TYPE "public"."guarantee_type" AS ENUM('BID', 'PERFORMANCE', 'ADVANCE_PAYMENT', 'RETENTION', 'FINANCIAL', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."instrument_kind" AS ENUM('GUARANTEE', 'LC');--> statement-breakpoint
CREATE TYPE "public"."instrument_status" AS ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED', 'RELEASED', 'EXPIRED', 'CLAIMED', 'CLOSED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."lc_drawing_status" AS ENUM('ACCEPTED', 'SETTLED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "bank_facilities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"bank_id" uuid NOT NULL,
	"facility_type" "facility_type" NOT NULL,
	"bank_reference" text DEFAULT '' NOT NULL,
	"currency" char(3) NOT NULL,
	"limit_amount" numeric(18, 3) NOT NULL,
	"start_date" date NOT NULL,
	"expiry_date" date NOT NULL,
	"margin_percent" numeric(7, 4),
	"rate_percent" numeric(7, 4),
	"collateral" text DEFAULT '' NOT NULL,
	"bank_account_id" uuid,
	"status" "facility_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"updated_by" uuid,
	"updated_by_label" text,
	"updated_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_facilities_limit_ck" CHECK ("bank_facilities"."limit_amount" > 0),
	CONSTRAINT "bank_facilities_dates_ck" CHECK ("bank_facilities"."expiry_date" > "bank_facilities"."start_date"),
	CONSTRAINT "bank_facilities_percent_ck" CHECK (("bank_facilities"."margin_percent" IS NULL OR "bank_facilities"."margin_percent" BETWEEN 0 AND 100) AND ("bank_facilities"."rate_percent" IS NULL OR "bank_facilities"."rate_percent" BETWEEN 0 AND 100)),
	CONSTRAINT "bank_facilities_account_ck" CHECK ("bank_facilities"."bank_account_id" IS NULL OR "bank_facilities"."facility_type" = 'OVERDRAFT')
);
--> statement-breakpoint
CREATE TABLE "bank_instruments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "instrument_kind" NOT NULL,
	"number" text,
	"facility_id" uuid NOT NULL,
	"guarantee_type" "guarantee_type",
	"beneficiary" text NOT NULL,
	"customer_id" uuid,
	"supplier_id" uuid,
	"purchase_order_id" uuid,
	"purpose" text DEFAULT '' NOT NULL,
	"currency" char(3) NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"tolerance_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"issue_date" date NOT NULL,
	"expiry_date" date NOT NULL,
	"claim_expiry_date" date,
	"latest_shipment_date" date,
	"incoterm" text DEFAULT '' NOT NULL,
	"port" text DEFAULT '' NOT NULL,
	"bank_reference" text,
	"status" "instrument_status" DEFAULT 'DRAFT' NOT NULL,
	"approval_request_id" uuid,
	"amend_amount" numeric(18, 3),
	"amend_expiry_date" date,
	"amend_reason" text,
	"amend_request_id" uuid,
	"amended_at" timestamp with time zone,
	"claim_amount" numeric(18, 3),
	"end_date" date,
	"reason" text,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"approved_by" uuid,
	"approved_by_label" text,
	"issued_by" uuid,
	"issued_by_label" text,
	"issued_at" timestamp with time zone,
	"ended_by" uuid,
	"ended_by_label" text,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_instruments_amount_ck" CHECK ("bank_instruments"."amount" > 0 AND ("bank_instruments"."amend_amount" IS NULL OR "bank_instruments"."amend_amount" > 0)),
	CONSTRAINT "bank_instruments_dates_ck" CHECK ("bank_instruments"."expiry_date" > "bank_instruments"."issue_date" AND ("bank_instruments"."claim_expiry_date" IS NULL OR "bank_instruments"."claim_expiry_date" >= "bank_instruments"."expiry_date")),
	CONSTRAINT "bank_instruments_tolerance_ck" CHECK ("bank_instruments"."tolerance_percent" BETWEEN 0 AND 10),
	CONSTRAINT "bank_instruments_kind_ck" CHECK (("bank_instruments"."kind" = 'GUARANTEE' AND "bank_instruments"."guarantee_type" IS NOT NULL AND "bank_instruments"."supplier_id" IS NULL AND "bank_instruments"."purchase_order_id" IS NULL AND "bank_instruments"."latest_shipment_date" IS NULL AND "bank_instruments"."tolerance_percent" = 0)
        OR ("bank_instruments"."kind" = 'LC' AND "bank_instruments"."guarantee_type" IS NULL AND "bank_instruments"."supplier_id" IS NOT NULL AND "bank_instruments"."customer_id" IS NULL AND "bank_instruments"."claim_expiry_date" IS NULL AND "bank_instruments"."claim_amount" IS NULL)),
	CONSTRAINT "bank_instruments_text_ck" CHECK (length(trim("bank_instruments"."beneficiary")) > 0)
);
--> statement-breakpoint
CREATE TABLE "facility_utilisation_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"facility_id" uuid NOT NULL,
	"as_of_date" date NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "facility_utilisation_notes_amount_ck" CHECK ("facility_utilisation_notes"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "lc_drawings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"instrument_id" uuid NOT NULL,
	"drawing_date" date NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"supplier_invoice_id" uuid,
	"status" "lc_drawing_status" DEFAULT 'ACCEPTED' NOT NULL,
	"settled_date" date,
	"reason" text,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"settled_by" uuid,
	"settled_by_label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lc_drawings_amount_ck" CHECK ("lc_drawings"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_bank_id_banks_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_facility_id_bank_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."bank_facilities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_amend_request_id_approval_requests_id_fk" FOREIGN KEY ("amend_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_instruments" ADD CONSTRAINT "bank_instruments_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_utilisation_notes" ADD CONSTRAINT "facility_utilisation_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_utilisation_notes" ADD CONSTRAINT "facility_utilisation_notes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_utilisation_notes" ADD CONSTRAINT "facility_utilisation_notes_facility_id_bank_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."bank_facilities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_utilisation_notes" ADD CONSTRAINT "facility_utilisation_notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lc_drawings" ADD CONSTRAINT "lc_drawings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lc_drawings" ADD CONSTRAINT "lc_drawings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lc_drawings" ADD CONSTRAINT "lc_drawings_instrument_id_bank_instruments_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."bank_instruments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lc_drawings" ADD CONSTRAINT "lc_drawings_supplier_invoice_id_supplier_invoices_id_fk" FOREIGN KEY ("supplier_invoice_id") REFERENCES "public"."supplier_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lc_drawings" ADD CONSTRAINT "lc_drawings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lc_drawings" ADD CONSTRAINT "lc_drawings_settled_by_users_id_fk" FOREIGN KEY ("settled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_facilities_company_code_uq" ON "bank_facilities" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_instruments_company_number_uq" ON "bank_instruments" USING btree ("company_id","kind","number");--> statement-breakpoint
CREATE INDEX "bank_instruments_facility_idx" ON "bank_instruments" USING btree ("facility_id","status");--> statement-breakpoint
CREATE INDEX "facility_utilisation_notes_facility_idx" ON "facility_utilisation_notes" USING btree ("facility_id","as_of_date");--> statement-breakpoint
CREATE INDEX "lc_drawings_instrument_idx" ON "lc_drawings" USING btree ("instrument_id","status");