CREATE TYPE "public"."customer_status" AS ENUM('ACTIVE', 'BLOCKED', 'INACTIVE');--> statement-breakpoint
CREATE TYPE "public"."sales_line_type" AS ENUM('GOODS', 'SERVICE');--> statement-breakpoint
CREATE TYPE "public"."sales_order_status" AS ENUM('DRAFT', 'APPROVED', 'ON_CREDIT_HOLD', 'RELEASED', 'CLOSED', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."control_kind" ADD VALUE 'AR';--> statement-breakpoint
CREATE TABLE "ar_open_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"document_date" date NOT NULL,
	"due_date" date NOT NULL,
	"currency" char(3) NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"base_amount" numeric(18, 3) NOT NULL,
	"status" "open_item_status" DEFAULT 'OPEN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"order_line_id" uuid NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"discount_percent" numeric(7, 4) NOT NULL,
	"tax_code_id" uuid NOT NULL,
	"vat_rate" numeric(7, 4) NOT NULL,
	"net_amount" numeric(18, 3) NOT NULL,
	"vat_amount" numeric(18, 3) NOT NULL,
	CONSTRAINT "customer_invoice_lines_qty_ck" CHECK ("customer_invoice_lines"."quantity" > 0 AND "customer_invoice_lines"."net_amount" >= 0 AND "customer_invoice_lines"."vat_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "customer_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text,
	"customer_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date NOT NULL,
	"currency" char(3) NOT NULL,
	"net_total" numeric(18, 3) NOT NULL,
	"vat_total" numeric(18, 3) NOT NULL,
	"gross_total" numeric(18, 3) NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status" "p2p_document_status" DEFAULT 'DRAFT' NOT NULL,
	"journal_id" uuid,
	"reversal_journal_id" uuid,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"posted_by" uuid,
	"posted_by_label" text,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_invoices_number_ck" CHECK (("customer_invoices"."number" IS NULL) = ("customer_invoices"."status" IN ('DRAFT', 'CANCELLED'))),
	CONSTRAINT "customer_invoices_amounts_ck" CHECK ("customer_invoices"."net_total" >= 0 AND "customer_invoices"."vat_total" >= 0 AND "customer_invoices"."gross_total" = "customer_invoices"."net_total" + "customer_invoices"."vat_total")
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_ar" text,
	"vat_number" text,
	"cr_number" text,
	"country" text NOT NULL,
	"currency" char(3) NOT NULL,
	"payment_terms_days" smallint NOT NULL,
	"credit_limit" numeric(18, 3) DEFAULT '0' NOT NULL,
	"credit_hold" boolean DEFAULT false NOT NULL,
	"credit_hold_reason" text,
	"credit_changed_by" uuid,
	"credit_changed_at" timestamp with time zone,
	"status" "customer_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_terms_ck" CHECK ("customers"."payment_terms_days" BETWEEN 0 AND 365),
	CONSTRAINT "customers_credit_ck" CHECK ("customers"."credit_limit" >= 0)
);
--> statement-breakpoint
CREATE TABLE "delivery_note_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"order_line_id" uuid NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	CONSTRAINT "delivery_note_lines_qty_ck" CHECK ("delivery_note_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "delivery_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"order_id" uuid NOT NULL,
	"delivery_date" date NOT NULL,
	"ship_to" text DEFAULT '' NOT NULL,
	"status" "p2p_document_status" DEFAULT 'DRAFT' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"posted_by" uuid,
	"posted_by_label" text,
	"posted_at" timestamp with time zone,
	"reversed_by" uuid,
	"reversed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"line_type" "sales_line_type" DEFAULT 'GOODS' NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"uom" text NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"discount_percent" numeric(7, 4) DEFAULT '0' NOT NULL,
	"tax_code_id" uuid NOT NULL,
	"vat_rate" numeric(7, 4) NOT NULL,
	"net_amount" numeric(18, 3) NOT NULL,
	"vat_amount" numeric(18, 3) NOT NULL,
	"account_id" uuid NOT NULL,
	"cost_center_id" uuid,
	"profit_center_id" uuid,
	"delivered_qty" numeric(18, 3) DEFAULT '0' NOT NULL,
	"invoiced_qty" numeric(18, 3) DEFAULT '0' NOT NULL,
	CONSTRAINT "sales_order_lines_qty_ck" CHECK ("sales_order_lines"."quantity" > 0 AND "sales_order_lines"."unit_price" >= 0 AND "sales_order_lines"."discount_percent" >= 0 AND "sales_order_lines"."discount_percent" <= 100),
	CONSTRAINT "sales_order_lines_progress_ck" CHECK ("sales_order_lines"."delivered_qty" >= 0 AND "sales_order_lines"."delivered_qty" <= "sales_order_lines"."quantity" AND "sales_order_lines"."invoiced_qty" >= 0 AND "sales_order_lines"."invoiced_qty" <= "sales_order_lines"."quantity" AND ("sales_order_lines"."line_type" = 'SERVICE' OR "sales_order_lines"."invoiced_qty" <= "sales_order_lines"."delivered_qty") AND ("sales_order_lines"."line_type" = 'GOODS' OR "sales_order_lines"."delivered_qty" = 0))
);
--> statement-breakpoint
CREATE TABLE "sales_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"order_date" date NOT NULL,
	"customer_reference" text DEFAULT '' NOT NULL,
	"status" "sales_order_status" DEFAULT 'DRAFT' NOT NULL,
	"net_total" numeric(18, 3) NOT NULL,
	"vat_total" numeric(18, 3) NOT NULL,
	"gross_total" numeric(18, 3) NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"credit_exposure" numeric(18, 3),
	"credit_limit_checked" numeric(18, 3),
	"credit_checked_at" timestamp with time zone,
	"credit_request_id" uuid,
	"released_by" uuid,
	"released_by_label" text,
	"released_at" timestamp with time zone,
	"closed_by" uuid,
	"closed_by_label" text,
	"closed_at" timestamp with time zone,
	"close_reason" text,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_orders_amounts_ck" CHECK ("sales_orders"."net_total" >= 0 AND "sales_orders"."vat_total" >= 0 AND "sales_orders"."gross_total" = "sales_orders"."net_total" + "sales_orders"."vat_total")
);
--> statement-breakpoint
CREATE TABLE "sales_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"ar_account_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ar_open_items" ADD CONSTRAINT "ar_open_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_open_items" ADD CONSTRAINT "ar_open_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_open_items" ADD CONSTRAINT "ar_open_items_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_open_items" ADD CONSTRAINT "ar_open_items_invoice_id_customer_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."customer_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ar_open_items" ADD CONSTRAINT "ar_open_items_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoice_lines" ADD CONSTRAINT "customer_invoice_lines_invoice_id_customer_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."customer_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoice_lines" ADD CONSTRAINT "customer_invoice_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoice_lines" ADD CONSTRAINT "customer_invoice_lines_order_line_id_sales_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."sales_order_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoice_lines" ADD CONSTRAINT "customer_invoice_lines_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_journal_id_journal_entries_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_reversal_journal_id_journal_entries_id_fk" FOREIGN KEY ("reversal_journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_credit_changed_by_users_id_fk" FOREIGN KEY ("credit_changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_note_lines" ADD CONSTRAINT "delivery_note_lines_delivery_id_delivery_notes_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."delivery_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_note_lines" ADD CONSTRAINT "delivery_note_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_note_lines" ADD CONSTRAINT "delivery_note_lines_order_line_id_sales_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."sales_order_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_reversed_by_users_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_cost_center_id_finance_dimensions_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."finance_dimensions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_profit_center_id_finance_dimensions_id_fk" FOREIGN KEY ("profit_center_id") REFERENCES "public"."finance_dimensions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_credit_request_id_approval_requests_id_fk" FOREIGN KEY ("credit_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_released_by_users_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_ar_account_id_gl_accounts_id_fk" FOREIGN KEY ("ar_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ar_open_items_invoice_uq" ON "ar_open_items" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "ar_open_items_company_due_idx" ON "ar_open_items" USING btree ("company_id","status","due_date");--> statement-breakpoint
CREATE INDEX "ar_open_items_customer_idx" ON "ar_open_items" USING btree ("customer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_invoice_lines_invoice_line_uq" ON "customer_invoice_lines" USING btree ("invoice_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_invoices_company_number_uq" ON "customer_invoices" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "customer_invoices_order_idx" ON "customer_invoices" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_company_code_uq" ON "customers" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_company_vat_uq" ON "customers" USING btree ("company_id","vat_number") WHERE "customers"."vat_number" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_note_lines_delivery_line_uq" ON "delivery_note_lines" USING btree ("delivery_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_notes_company_number_uq" ON "delivery_notes" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "delivery_notes_order_idx" ON "delivery_notes" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_order_lines_order_line_uq" ON "sales_order_lines" USING btree ("order_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_orders_company_number_uq" ON "sales_orders" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "sales_orders_company_status_idx" ON "sales_orders" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "sales_orders_customer_idx" ON "sales_orders" USING btree ("customer_id");