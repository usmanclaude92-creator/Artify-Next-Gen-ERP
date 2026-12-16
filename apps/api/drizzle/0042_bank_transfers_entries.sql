CREATE TYPE "public"."bank_account_kind" AS ENUM('BANK', 'CASH');--> statement-breakpoint
CREATE TYPE "public"."bank_entry_kind" AS ENUM('CHARGE', 'INTEREST', 'OTHER_RECEIPT');--> statement-breakpoint
CREATE TYPE "public"."bank_entry_status" AS ENUM('DRAFT', 'POSTED', 'REVERSED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."bank_transfer_status" AS ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'POSTED', 'REVERSED', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."journal_type" ADD VALUE 'BANK_TRANSFER';--> statement-breakpoint
ALTER TYPE "public"."journal_type" ADD VALUE 'BANK_ENTRY';--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE 'CASH';--> statement-breakpoint
CREATE TABLE "bank_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text,
	"kind" "bank_entry_kind" NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"entry_date" date NOT NULL,
	"currency" char(3) NOT NULL,
	"net_amount" numeric(18, 3) NOT NULL,
	"vat_amount" numeric(18, 3) NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"statement_line_id" uuid,
	"status" "bank_entry_status" DEFAULT 'DRAFT' NOT NULL,
	"journal_id" uuid,
	"reversal_journal_id" uuid,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"posted_by" uuid,
	"posted_by_label" text,
	"posted_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_entries_amount_ck" CHECK ("bank_entries"."amount" > 0 AND "bank_entries"."net_amount" > 0 AND "bank_entries"."vat_amount" >= 0 AND "bank_entries"."amount" = "bank_entries"."net_amount" + "bank_entries"."vat_amount"),
	CONSTRAINT "bank_entries_interest_vat_ck" CHECK ("bank_entries"."kind" <> 'INTEREST' OR "bank_entries"."vat_amount" = 0),
	CONSTRAINT "bank_entries_number_ck" CHECK (("bank_entries"."number" IS NULL) = ("bank_entries"."status" NOT IN ('POSTED', 'REVERSED')))
);
--> statement-breakpoint
CREATE TABLE "bank_entry_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"description" text NOT NULL,
	"net_amount" numeric(18, 3) NOT NULL,
	"tax_code_id" uuid,
	"vat_rate" numeric(7, 4) DEFAULT '0' NOT NULL,
	"vat_amount" numeric(18, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_entry_lines_amount_ck" CHECK ("bank_entry_lines"."net_amount" > 0 AND "bank_entry_lines"."vat_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "bank_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text,
	"from_account_id" uuid NOT NULL,
	"to_account_id" uuid NOT NULL,
	"transfer_date" date NOT NULL,
	"currency" char(3) NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status" "bank_transfer_status" DEFAULT 'DRAFT' NOT NULL,
	"approval_request_id" uuid,
	"journal_id" uuid,
	"reversal_journal_id" uuid,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"approved_by" uuid,
	"approved_by_label" text,
	"posted_by" uuid,
	"posted_by_label" text,
	"posted_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_transfers_accounts_ck" CHECK ("bank_transfers"."from_account_id" <> "bank_transfers"."to_account_id"),
	CONSTRAINT "bank_transfers_amount_ck" CHECK ("bank_transfers"."amount" > 0),
	CONSTRAINT "bank_transfers_number_ck" CHECK (("bank_transfers"."number" IS NULL) = ("bank_transfers"."status" NOT IN ('POSTED', 'REVERSED')))
);
--> statement-breakpoint
CREATE TABLE "treasury_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"charges_account_id" uuid,
	"interest_account_id" uuid,
	"updated_by" uuid,
	"updated_by_label" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bank_accounts" DROP CONSTRAINT "bank_accounts_number_ck";--> statement-breakpoint
ALTER TABLE "bank_accounts" ALTER COLUMN "bank_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "kind" "bank_account_kind" DEFAULT 'BANK' NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_entries" ADD CONSTRAINT "bank_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entries" ADD CONSTRAINT "bank_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entries" ADD CONSTRAINT "bank_entries_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entries" ADD CONSTRAINT "bank_entries_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entries" ADD CONSTRAINT "bank_entries_statement_line_id_bank_statement_lines_id_fk" FOREIGN KEY ("statement_line_id") REFERENCES "public"."bank_statement_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entries" ADD CONSTRAINT "bank_entries_journal_id_journal_entries_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entries" ADD CONSTRAINT "bank_entries_reversal_journal_id_journal_entries_id_fk" FOREIGN KEY ("reversal_journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entries" ADD CONSTRAINT "bank_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entries" ADD CONSTRAINT "bank_entries_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entry_lines" ADD CONSTRAINT "bank_entry_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entry_lines" ADD CONSTRAINT "bank_entry_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entry_lines" ADD CONSTRAINT "bank_entry_lines_entry_id_bank_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."bank_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entry_lines" ADD CONSTRAINT "bank_entry_lines_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_entry_lines" ADD CONSTRAINT "bank_entry_lines_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_from_account_id_bank_accounts_id_fk" FOREIGN KEY ("from_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_to_account_id_bank_accounts_id_fk" FOREIGN KEY ("to_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_journal_id_journal_entries_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_reversal_journal_id_journal_entries_id_fk" FOREIGN KEY ("reversal_journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD CONSTRAINT "treasury_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD CONSTRAINT "treasury_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD CONSTRAINT "treasury_settings_charges_account_id_gl_accounts_id_fk" FOREIGN KEY ("charges_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD CONSTRAINT "treasury_settings_interest_account_id_gl_accounts_id_fk" FOREIGN KEY ("interest_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD CONSTRAINT "treasury_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_entries_company_number_uq" ON "bank_entries" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "bank_entries_company_status_idx" ON "bank_entries" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_entries_statement_line_uq" ON "bank_entries" USING btree ("statement_line_id") WHERE "bank_entries"."statement_line_id" IS NOT NULL AND "bank_entries"."status" IN ('DRAFT', 'POSTED');--> statement-breakpoint
CREATE UNIQUE INDEX "bank_entry_lines_entry_line_uq" ON "bank_entry_lines" USING btree ("entry_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transfers_company_number_uq" ON "bank_transfers" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "bank_transfers_company_status_idx" ON "bank_transfers" USING btree ("company_id","status");--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_number_ck" CHECK (("bank_accounts"."kind" = 'BANK' AND "bank_accounts"."bank_id" IS NOT NULL AND length(trim("bank_accounts"."account_number")) >= 4) OR ("bank_accounts"."kind" = 'CASH' AND "bank_accounts"."bank_id" IS NULL AND "bank_accounts"."account_number" = '' AND "bank_accounts"."iban" = ''));--> statement-breakpoint
ALTER TABLE "payment_runs" ADD CONSTRAINT "payment_runs_method_ck" CHECK ("payment_runs"."method"::text <> 'CASH');