CREATE TYPE "public"."account_class" AS ENUM('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE');--> statement-breakpoint
CREATE TYPE "public"."journal_status" AS ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'POSTED', 'REJECTED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."journal_type" AS ENUM('GENERAL', 'AP_INVOICE', 'AR_INVOICE', 'PAYMENT', 'RECEIPT', 'DEPRECIATION', 'ACCRUAL', 'FX_REVALUATION', 'YEAR_END');--> statement-breakpoint
CREATE TABLE "gl_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_ar" text,
	"account_class" "account_class" NOT NULL,
	"sub_class" text NOT NULL,
	"parent_id" uuid,
	"currency" char(3),
	"is_reconcilable" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gl_accounts_parent_ck" CHECK ("gl_accounts"."parent_id" IS NULL OR "gl_accounts"."parent_id" <> "gl_accounts"."id")
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"voucher_type" "journal_type" NOT NULL,
	"status" "journal_status" DEFAULT 'DRAFT' NOT NULL,
	"voucher_date" date NOT NULL,
	"posting_date" date NOT NULL,
	"period_id" uuid,
	"currency" char(3) NOT NULL,
	"total_debit" numeric(18, 3) NOT NULL,
	"total_credit" numeric(18, 3) NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"narration" text DEFAULT '' NOT NULL,
	"reversal_of" uuid,
	"created_by" uuid,
	"created_by_label" text NOT NULL,
	"posted_by" uuid,
	"posted_by_label" text,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_totals_ck" CHECK ("journal_entries"."total_debit" >= 0 AND "journal_entries"."total_credit" >= 0),
	CONSTRAINT "journal_entries_posted_ck" CHECK ("journal_entries"."status" <> 'POSTED' OR ("journal_entries"."period_id" IS NOT NULL AND "journal_entries"."posted_at" IS NOT NULL AND "journal_entries"."posted_by_label" IS NOT NULL)),
	CONSTRAINT "journal_entries_reversal_ck" CHECK ("journal_entries"."reversal_of" IS NULL OR "journal_entries"."reversal_of" <> "journal_entries"."id")
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"account_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"rate" numeric(18, 8) DEFAULT '1' NOT NULL,
	"debit" numeric(18, 3) DEFAULT '0' NOT NULL,
	"credit" numeric(18, 3) DEFAULT '0' NOT NULL,
	"base_debit" numeric(18, 3) DEFAULT '0' NOT NULL,
	"base_credit" numeric(18, 3) DEFAULT '0' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	CONSTRAINT "journal_lines_amounts_ck" CHECK ("journal_lines"."debit" >= 0 AND "journal_lines"."credit" >= 0 AND "journal_lines"."base_debit" >= 0 AND "journal_lines"."base_credit" >= 0),
	CONSTRAINT "journal_lines_one_side_ck" CHECK (NOT ("journal_lines"."debit" > 0 AND "journal_lines"."credit" > 0) AND NOT ("journal_lines"."base_debit" > 0 AND "journal_lines"."base_credit" > 0)),
	CONSTRAINT "journal_lines_rate_ck" CHECK ("journal_lines"."rate" > 0)
);
--> statement-breakpoint
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_period_id_fiscal_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."fiscal_periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gl_accounts_company_code_uq" ON "gl_accounts" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "gl_accounts_parent_idx" ON "gl_accounts" USING btree ("company_id","parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_company_number_uq" ON "journal_entries" USING btree ("company_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_reversal_uq" ON "journal_entries" USING btree ("reversal_of");--> statement-breakpoint
CREATE INDEX "journal_entries_company_date_idx" ON "journal_entries" USING btree ("company_id","posting_date");--> statement-breakpoint
CREATE INDEX "journal_entries_company_status_idx" ON "journal_entries" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_lines_entry_line_uq" ON "journal_lines" USING btree ("entry_id","line_no");--> statement-breakpoint
CREATE INDEX "journal_lines_company_account_idx" ON "journal_lines" USING btree ("company_id","account_id");