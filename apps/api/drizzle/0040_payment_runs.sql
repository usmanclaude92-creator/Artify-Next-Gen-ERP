CREATE TYPE "public"."cheque_book_status" AS ENUM('ACTIVE', 'EXHAUSTED');--> statement-breakpoint
CREATE TYPE "public"."cheque_status" AS ENUM('ISSUED', 'VOID');--> statement-breakpoint
CREATE TYPE "public"."payment_file_format" AS ENUM('PAIN001', 'CSV');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('TRANSFER', 'CHEQUE');--> statement-breakpoint
CREATE TYPE "public"."payment_run_status" AS ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'RELEASED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "cheque_books" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"first_number" integer NOT NULL,
	"last_number" integer NOT NULL,
	"next_number" integer NOT NULL,
	"status" "cheque_book_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cheque_books_range_ck" CHECK ("cheque_books"."first_number" >= 1 AND "cheque_books"."last_number" >= "cheque_books"."first_number" AND "cheque_books"."last_number" - "cheque_books"."first_number" < 1000),
	CONSTRAINT "cheque_books_next_ck" CHECK ("cheque_books"."next_number" BETWEEN "cheque_books"."first_number" AND "cheque_books"."last_number" + 1)
);
--> statement-breakpoint
CREATE TABLE "issued_cheques" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"cheque_book_id" uuid NOT NULL,
	"cheque_number" integer NOT NULL,
	"payment_id" uuid,
	"payee" text DEFAULT '' NOT NULL,
	"amount" numeric(18, 3),
	"cheque_date" date NOT NULL,
	"status" "cheque_status" NOT NULL,
	"void_reason" text,
	"created_by" uuid,
	"created_by_label" text NOT NULL,
	"voided_by" uuid,
	"voided_by_label" text,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issued_cheques_void_ck" CHECK ("issued_cheques"."status" <> 'VOID' OR length(trim(coalesce("issued_cheques"."void_reason", ''))) > 0),
	CONSTRAINT "issued_cheques_issued_ck" CHECK ("issued_cheques"."payment_id" IS NOT NULL OR "issued_cheques"."status" = 'VOID')
);
--> statement-breakpoint
CREATE TABLE "payment_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"format" "payment_file_format" NOT NULL,
	"file_hash" text NOT NULL,
	"payment_count" integer NOT NULL,
	"total" numeric(18, 3) NOT NULL,
	"is_duplicate" boolean NOT NULL,
	"reason" text,
	"generated_by" uuid NOT NULL,
	"generated_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_files_duplicate_ck" CHECK (NOT "payment_files"."is_duplicate" OR length(trim(coalesce("payment_files"."reason", ''))) > 0)
);
--> statement-breakpoint
CREATE TABLE "payment_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"payment_date" date NOT NULL,
	"pay_by" date NOT NULL,
	"method" "payment_method" NOT NULL,
	"currency" char(3) NOT NULL,
	"status" "payment_run_status" DEFAULT 'DRAFT' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"approved_by" uuid,
	"approved_by_label" text,
	"approved_total" numeric(18, 3),
	"released_by" uuid,
	"released_by_label" text,
	"released_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_bank_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"bank_name" text NOT NULL,
	"swift_code" text NOT NULL,
	"account_number" text DEFAULT '' NOT NULL,
	"iban" text DEFAULT '' NOT NULL,
	"currency" char(3) NOT NULL,
	"beneficiary_name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_by_label" text NOT NULL,
	"updated_by" uuid,
	"updated_by_label" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_by" uuid,
	"verified_by_label" text,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_bank_accounts_number_ck" CHECK ("supplier_bank_accounts"."account_number" <> '' OR "supplier_bank_accounts"."iban" <> ''),
	CONSTRAINT "supplier_bank_accounts_verified_ck" CHECK (("supplier_bank_accounts"."verified_at" IS NULL) = ("supplier_bank_accounts"."verified_by_label" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD COLUMN "method" "payment_method" DEFAULT 'TRANSFER' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD COLUMN "supplier_bank_account_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD COLUMN "bank_details_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cheque_books" ADD CONSTRAINT "cheque_books_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cheque_books" ADD CONSTRAINT "cheque_books_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cheque_books" ADD CONSTRAINT "cheque_books_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cheque_books" ADD CONSTRAINT "cheque_books_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issued_cheques" ADD CONSTRAINT "issued_cheques_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issued_cheques" ADD CONSTRAINT "issued_cheques_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issued_cheques" ADD CONSTRAINT "issued_cheques_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issued_cheques" ADD CONSTRAINT "issued_cheques_cheque_book_id_cheque_books_id_fk" FOREIGN KEY ("cheque_book_id") REFERENCES "public"."cheque_books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issued_cheques" ADD CONSTRAINT "issued_cheques_payment_id_supplier_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."supplier_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issued_cheques" ADD CONSTRAINT "issued_cheques_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issued_cheques" ADD CONSTRAINT "issued_cheques_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_files" ADD CONSTRAINT "payment_files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_files" ADD CONSTRAINT "payment_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_files" ADD CONSTRAINT "payment_files_run_id_payment_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payment_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_files" ADD CONSTRAINT "payment_files_generated_by_users_id_fk" FOREIGN KEY ("generated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_runs" ADD CONSTRAINT "payment_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_runs" ADD CONSTRAINT "payment_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_runs" ADD CONSTRAINT "payment_runs_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_runs" ADD CONSTRAINT "payment_runs_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_runs" ADD CONSTRAINT "payment_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_runs" ADD CONSTRAINT "payment_runs_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_runs" ADD CONSTRAINT "payment_runs_released_by_users_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cheque_books_account_idx" ON "cheque_books" USING btree ("bank_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cheque_books_one_active_uq" ON "cheque_books" USING btree ("bank_account_id") WHERE "cheque_books"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "issued_cheques_account_number_uq" ON "issued_cheques" USING btree ("bank_account_id","cheque_number");--> statement-breakpoint
CREATE UNIQUE INDEX "issued_cheques_payment_uq" ON "issued_cheques" USING btree ("payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_files_run_sequence_uq" ON "payment_files" USING btree ("run_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_runs_company_number_uq" ON "payment_runs" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "payment_runs_company_status_idx" ON "payment_runs" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "supplier_bank_accounts_supplier_idx" ON "supplier_bank_accounts" USING btree ("supplier_id");--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_run_id_payment_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payment_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplier_bank_account_id_supplier_bank_accounts_id_fk" FOREIGN KEY ("supplier_bank_account_id") REFERENCES "public"."supplier_bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_payments_run_idx" ON "supplier_payments" USING btree ("run_id");--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_method_account_ck" CHECK ("supplier_payments"."method" = 'TRANSFER' OR "supplier_payments"."supplier_bank_account_id" IS NULL);