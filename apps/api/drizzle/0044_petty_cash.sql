CREATE TYPE "public"."petty_cash_count_status" AS ENUM('RECORDED', 'SIGNED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."petty_cash_fund_status" AS ENUM('ACTIVE', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."petty_cash_voucher_status" AS ENUM('DRAFT', 'SUBMITTED', 'POSTED', 'REVERSED', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."journal_type" ADD VALUE 'PETTY_CASH';--> statement-breakpoint
CREATE TABLE "petty_cash_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"fund_id" uuid NOT NULL,
	"number" text,
	"count_date" date NOT NULL,
	"counted_amount" numeric(18, 3) NOT NULL,
	"expected_amount" numeric(18, 3) NOT NULL,
	"difference" numeric(18, 3) NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"status" "petty_cash_count_status" DEFAULT 'RECORDED' NOT NULL,
	"counted_by" uuid NOT NULL,
	"counted_by_label" text NOT NULL,
	"signed_by" uuid,
	"signed_by_label" text,
	"signed_at" timestamp with time zone,
	"journal_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "petty_cash_counts_amount_ck" CHECK ("petty_cash_counts"."counted_amount" >= 0 AND "petty_cash_counts"."difference" = "petty_cash_counts"."counted_amount" - "petty_cash_counts"."expected_amount")
);
--> statement-breakpoint
CREATE TABLE "petty_cash_funds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"custodian_id" uuid NOT NULL,
	"custodian_label" text NOT NULL,
	"imprest_amount" numeric(18, 3) NOT NULL,
	"voucher_limit" numeric(18, 3) NOT NULL,
	"status" "petty_cash_fund_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"updated_by" uuid,
	"updated_by_label" text,
	"updated_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "petty_cash_funds_amounts_ck" CHECK ("petty_cash_funds"."imprest_amount" > 0 AND "petty_cash_funds"."voucher_limit" > 0 AND "petty_cash_funds"."voucher_limit" <= "petty_cash_funds"."imprest_amount")
);
--> statement-breakpoint
CREATE TABLE "petty_cash_voucher_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"voucher_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"description" text NOT NULL,
	"net_amount" numeric(18, 3) NOT NULL,
	"tax_code_id" uuid NOT NULL,
	"vat_rate" numeric(7, 4) DEFAULT '0' NOT NULL,
	"vat_amount" numeric(18, 3) NOT NULL,
	"cost_center" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "petty_cash_voucher_lines_amount_ck" CHECK ("petty_cash_voucher_lines"."net_amount" > 0 AND "petty_cash_voucher_lines"."vat_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "petty_cash_vouchers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"fund_id" uuid NOT NULL,
	"number" text,
	"voucher_date" date NOT NULL,
	"payee" text NOT NULL,
	"receipt_reference" text DEFAULT '' NOT NULL,
	"currency" char(3) NOT NULL,
	"net_amount" numeric(18, 3) NOT NULL,
	"vat_amount" numeric(18, 3) NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"status" "petty_cash_voucher_status" DEFAULT 'DRAFT' NOT NULL,
	"submitted_at" timestamp with time zone,
	"journal_id" uuid,
	"reversal_journal_id" uuid,
	"replenishment_transfer_id" uuid,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"posted_by" uuid,
	"posted_by_label" text,
	"posted_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "petty_cash_vouchers_amount_ck" CHECK ("petty_cash_vouchers"."amount" > 0 AND "petty_cash_vouchers"."net_amount" > 0 AND "petty_cash_vouchers"."vat_amount" >= 0 AND "petty_cash_vouchers"."amount" = "petty_cash_vouchers"."net_amount" + "petty_cash_vouchers"."vat_amount"),
	CONSTRAINT "petty_cash_vouchers_number_ck" CHECK (("petty_cash_vouchers"."number" IS NULL) = ("petty_cash_vouchers"."status" NOT IN ('POSTED', 'REVERSED')))
);
--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD COLUMN "petty_cash_fund_id" uuid;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD COLUMN "petty_cash_difference_account_id" uuid;--> statement-breakpoint
ALTER TABLE "petty_cash_counts" ADD CONSTRAINT "petty_cash_counts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_counts" ADD CONSTRAINT "petty_cash_counts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_counts" ADD CONSTRAINT "petty_cash_counts_fund_id_petty_cash_funds_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."petty_cash_funds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_counts" ADD CONSTRAINT "petty_cash_counts_counted_by_users_id_fk" FOREIGN KEY ("counted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_counts" ADD CONSTRAINT "petty_cash_counts_signed_by_users_id_fk" FOREIGN KEY ("signed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_counts" ADD CONSTRAINT "petty_cash_counts_journal_id_journal_entries_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_funds" ADD CONSTRAINT "petty_cash_funds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_funds" ADD CONSTRAINT "petty_cash_funds_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_funds" ADD CONSTRAINT "petty_cash_funds_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_funds" ADD CONSTRAINT "petty_cash_funds_custodian_id_users_id_fk" FOREIGN KEY ("custodian_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_funds" ADD CONSTRAINT "petty_cash_funds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_funds" ADD CONSTRAINT "petty_cash_funds_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_voucher_lines" ADD CONSTRAINT "petty_cash_voucher_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_voucher_lines" ADD CONSTRAINT "petty_cash_voucher_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_voucher_lines" ADD CONSTRAINT "petty_cash_voucher_lines_voucher_id_petty_cash_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."petty_cash_vouchers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_voucher_lines" ADD CONSTRAINT "petty_cash_voucher_lines_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_voucher_lines" ADD CONSTRAINT "petty_cash_voucher_lines_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_vouchers" ADD CONSTRAINT "petty_cash_vouchers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_vouchers" ADD CONSTRAINT "petty_cash_vouchers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_vouchers" ADD CONSTRAINT "petty_cash_vouchers_fund_id_petty_cash_funds_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."petty_cash_funds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_vouchers" ADD CONSTRAINT "petty_cash_vouchers_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_vouchers" ADD CONSTRAINT "petty_cash_vouchers_journal_id_journal_entries_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_vouchers" ADD CONSTRAINT "petty_cash_vouchers_reversal_journal_id_journal_entries_id_fk" FOREIGN KEY ("reversal_journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_vouchers" ADD CONSTRAINT "petty_cash_vouchers_replenishment_transfer_id_bank_transfers_id_fk" FOREIGN KEY ("replenishment_transfer_id") REFERENCES "public"."bank_transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_vouchers" ADD CONSTRAINT "petty_cash_vouchers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_vouchers" ADD CONSTRAINT "petty_cash_vouchers_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "petty_cash_counts_company_number_uq" ON "petty_cash_counts" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "petty_cash_counts_fund_idx" ON "petty_cash_counts" USING btree ("fund_id","count_date");--> statement-breakpoint
CREATE UNIQUE INDEX "petty_cash_funds_company_code_uq" ON "petty_cash_funds" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "petty_cash_funds_account_uq" ON "petty_cash_funds" USING btree ("bank_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "petty_cash_voucher_lines_voucher_line_uq" ON "petty_cash_voucher_lines" USING btree ("voucher_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "petty_cash_vouchers_company_number_uq" ON "petty_cash_vouchers" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "petty_cash_vouchers_fund_status_idx" ON "petty_cash_vouchers" USING btree ("fund_id","status");--> statement-breakpoint
ALTER TABLE "bank_transfers" ADD CONSTRAINT "bank_transfers_petty_cash_fund_id_petty_cash_funds_id_fk" FOREIGN KEY ("petty_cash_fund_id") REFERENCES "public"."petty_cash_funds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_settings" ADD CONSTRAINT "treasury_settings_petty_cash_difference_account_id_gl_accounts_id_fk" FOREIGN KEY ("petty_cash_difference_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;