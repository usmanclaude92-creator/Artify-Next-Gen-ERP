CREATE TYPE "public"."sales_quotation_status" AS ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'CONVERTED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "sales_quotation_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_id" uuid NOT NULL,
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
	CONSTRAINT "sales_quotation_lines_qty_ck" CHECK ("sales_quotation_lines"."quantity" > 0 AND "sales_quotation_lines"."unit_price" >= 0 AND "sales_quotation_lines"."discount_percent" >= 0 AND "sales_quotation_lines"."discount_percent" <= 100)
);
--> statement-breakpoint
CREATE TABLE "sales_quotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"quote_date" date NOT NULL,
	"valid_until" date NOT NULL,
	"customer_reference" text DEFAULT '' NOT NULL,
	"status" "sales_quotation_status" DEFAULT 'DRAFT' NOT NULL,
	"net_total" numeric(18, 3) NOT NULL,
	"vat_total" numeric(18, 3) NOT NULL,
	"gross_total" numeric(18, 3) NOT NULL,
	"max_discount_percent" numeric(7, 4) DEFAULT '0' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"approval_request_id" uuid,
	"approved_by" uuid,
	"approved_by_label" text,
	"order_id" uuid,
	"cancel_reason" text,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_quotations_amounts_ck" CHECK ("sales_quotations"."net_total" >= 0 AND "sales_quotations"."vat_total" >= 0 AND "sales_quotations"."gross_total" = "sales_quotations"."net_total" + "sales_quotations"."vat_total"),
	CONSTRAINT "sales_quotations_validity_ck" CHECK ("sales_quotations"."valid_until" >= "sales_quotations"."quote_date" AND "sales_quotations"."valid_until" <= "sales_quotations"."quote_date" + 90),
	CONSTRAINT "sales_quotations_converted_ck" CHECK (("sales_quotations"."status" = 'CONVERTED') = ("sales_quotations"."order_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "sales_quotation_lines" ADD CONSTRAINT "sales_quotation_lines_quotation_id_sales_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."sales_quotations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotation_lines" ADD CONSTRAINT "sales_quotation_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotation_lines" ADD CONSTRAINT "sales_quotation_lines_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotation_lines" ADD CONSTRAINT "sales_quotation_lines_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotation_lines" ADD CONSTRAINT "sales_quotation_lines_cost_center_id_finance_dimensions_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."finance_dimensions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotation_lines" ADD CONSTRAINT "sales_quotation_lines_profit_center_id_finance_dimensions_id_fk" FOREIGN KEY ("profit_center_id") REFERENCES "public"."finance_dimensions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_quotation_lines_line_uq" ON "sales_quotation_lines" USING btree ("quotation_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_quotations_company_number_uq" ON "sales_quotations" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "sales_quotations_company_status_idx" ON "sales_quotations" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "sales_quotations_customer_idx" ON "sales_quotations" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_quotations_order_uq" ON "sales_quotations" USING btree ("order_id");