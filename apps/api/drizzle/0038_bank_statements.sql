CREATE TYPE "public"."bank_match_rule" AS ENUM('R1', 'R2', 'MANUAL');--> statement-breakpoint
CREATE TYPE "public"."bank_reconciliation_status" AS ENUM('DRAFT', 'SUBMITTED', 'SIGNED');--> statement-breakpoint
CREATE TYPE "public"."statement_format" AS ENUM('CSV', 'MT940');--> statement-breakpoint
CREATE TABLE "bank_match_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"statement_line_id" uuid,
	"journal_line_id" uuid,
	"amount" numeric(18, 3) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_match_items_side_ck" CHECK (("bank_match_items"."statement_line_id" IS NULL) <> ("bank_match_items"."journal_line_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "bank_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"rule" "bank_match_rule" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_by_label" text NOT NULL,
	"undone_by" uuid,
	"undone_by_label" text,
	"undone_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_matches_undone_ck" CHECK ("bank_matches"."is_active" OR ("bank_matches"."undone_at" IS NOT NULL AND "bank_matches"."undone_by_label" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "bank_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"statement_id" uuid NOT NULL,
	"statement_date" date NOT NULL,
	"book_balance" numeric(18, 3) NOT NULL,
	"bank_balance" numeric(18, 3) NOT NULL,
	"bank_only_total" numeric(18, 3) NOT NULL,
	"book_only_total" numeric(18, 3) NOT NULL,
	"difference" numeric(18, 3) NOT NULL,
	"status" "bank_reconciliation_status" DEFAULT 'DRAFT' NOT NULL,
	"prepared_by" uuid,
	"prepared_by_label" text NOT NULL,
	"submitted_at" timestamp with time zone,
	"signed_by" uuid,
	"signed_by_label" text,
	"signed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_reconciliations_signed_ck" CHECK ("bank_reconciliations"."status" <> 'SIGNED' OR ("bank_reconciliations"."signed_at" IS NOT NULL AND "bank_reconciliations"."signed_by_label" IS NOT NULL AND "bank_reconciliations"."difference" = 0)),
	CONSTRAINT "bank_reconciliations_submitted_ck" CHECK ("bank_reconciliations"."status" = 'DRAFT' OR ("bank_reconciliations"."submitted_at" IS NOT NULL AND "bank_reconciliations"."difference" = 0))
);
--> statement-breakpoint
CREATE TABLE "bank_statement_formats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"delimiter" text DEFAULT 'COMMA' NOT NULL,
	"has_header" boolean DEFAULT true NOT NULL,
	"date_format" text DEFAULT 'YYYY-MM-DD' NOT NULL,
	"date_column" smallint NOT NULL,
	"value_date_column" smallint,
	"amount_column" smallint,
	"debit_column" smallint,
	"credit_column" smallint,
	"reference_column" smallint,
	"counterparty_column" smallint,
	"description_column" smallint,
	"updated_by" uuid,
	"updated_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statement_formats_ck" CHECK ("bank_statement_formats"."delimiter" IN ('COMMA', 'SEMICOLON') AND "bank_statement_formats"."date_format" IN ('YYYY-MM-DD', 'DD/MM/YYYY') AND (("bank_statement_formats"."amount_column" IS NOT NULL) <> ("bank_statement_formats"."debit_column" IS NOT NULL AND "bank_statement_formats"."credit_column" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "bank_statement_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"statement_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"booking_date" date NOT NULL,
	"value_date" date NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"counterparty" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statement_lines_amount_ck" CHECK ("bank_statement_lines"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "bank_statements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"statement_no" text DEFAULT '' NOT NULL,
	"from_date" date NOT NULL,
	"statement_date" date NOT NULL,
	"currency" char(3) NOT NULL,
	"opening_balance" numeric(18, 3) NOT NULL,
	"closing_balance" numeric(18, 3) NOT NULL,
	"format" "statement_format" NOT NULL,
	"file_hash" text NOT NULL,
	"line_count" integer NOT NULL,
	"imported_by" uuid,
	"imported_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statements_dates_ck" CHECK ("bank_statements"."from_date" <= "bank_statements"."statement_date"),
	CONSTRAINT "bank_statements_lines_ck" CHECK ("bank_statements"."line_count" >= 0 AND "bank_statements"."line_count" <= 5000)
);
--> statement-breakpoint
ALTER TABLE "bank_match_items" ADD CONSTRAINT "bank_match_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match_items" ADD CONSTRAINT "bank_match_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match_items" ADD CONSTRAINT "bank_match_items_match_id_bank_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."bank_matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match_items" ADD CONSTRAINT "bank_match_items_statement_line_id_bank_statement_lines_id_fk" FOREIGN KEY ("statement_line_id") REFERENCES "public"."bank_statement_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match_items" ADD CONSTRAINT "bank_match_items_journal_line_id_journal_lines_id_fk" FOREIGN KEY ("journal_line_id") REFERENCES "public"."journal_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_undone_by_users_id_fk" FOREIGN KEY ("undone_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_statement_id_bank_statements_id_fk" FOREIGN KEY ("statement_id") REFERENCES "public"."bank_statements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_signed_by_users_id_fk" FOREIGN KEY ("signed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_formats" ADD CONSTRAINT "bank_statement_formats_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_formats" ADD CONSTRAINT "bank_statement_formats_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_formats" ADD CONSTRAINT "bank_statement_formats_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_formats" ADD CONSTRAINT "bank_statement_formats_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_statement_id_bank_statements_id_fk" FOREIGN KEY ("statement_id") REFERENCES "public"."bank_statements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_match_items_match_idx" ON "bank_match_items" USING btree ("match_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_match_items_statement_line_uq" ON "bank_match_items" USING btree ("statement_line_id") WHERE "bank_match_items"."is_active" AND "bank_match_items"."statement_line_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_match_items_journal_line_uq" ON "bank_match_items" USING btree ("journal_line_id") WHERE "bank_match_items"."is_active" AND "bank_match_items"."journal_line_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "bank_matches_account_idx" ON "bank_matches" USING btree ("bank_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_reconciliations_statement_uq" ON "bank_reconciliations" USING btree ("statement_id");--> statement-breakpoint
CREATE INDEX "bank_reconciliations_account_idx" ON "bank_reconciliations" USING btree ("bank_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statement_formats_account_uq" ON "bank_statement_formats" USING btree ("bank_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statement_lines_statement_line_uq" ON "bank_statement_lines" USING btree ("statement_id","line_no");--> statement-breakpoint
CREATE INDEX "bank_statement_lines_account_idx" ON "bank_statement_lines" USING btree ("bank_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statements_account_date_uq" ON "bank_statements" USING btree ("bank_account_id","statement_date");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statements_account_hash_uq" ON "bank_statements" USING btree ("bank_account_id","file_hash");