CREATE TYPE "public"."purchase_requisition_status" AS ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'CONVERTED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "purchase_requisition_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requisition_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"uom" text NOT NULL,
	"estimated_unit_price" numeric(18, 6) NOT NULL,
	"estimated_amount" numeric(18, 3) NOT NULL,
	"account_id" uuid NOT NULL,
	"cost_center_id" uuid,
	CONSTRAINT "purchase_requisition_lines_qty_ck" CHECK ("purchase_requisition_lines"."quantity" > 0 AND "purchase_requisition_lines"."estimated_unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_requisitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"needed_by" date,
	"notes" text DEFAULT '' NOT NULL,
	"status" "purchase_requisition_status" DEFAULT 'DRAFT' NOT NULL,
	"currency" char(3) NOT NULL,
	"estimated_total" numeric(18, 3) NOT NULL,
	"approval_request_id" uuid,
	"approved_by" uuid,
	"approved_by_label" text,
	"po_id" uuid,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_requisitions_converted_ck" CHECK (("purchase_requisitions"."status" = 'CONVERTED') = ("purchase_requisitions"."po_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "requisition_line_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_requisition_lines" ADD CONSTRAINT "purchase_requisition_lines_requisition_id_purchase_requisitions_id_fk" FOREIGN KEY ("requisition_id") REFERENCES "public"."purchase_requisitions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition_lines" ADD CONSTRAINT "purchase_requisition_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition_lines" ADD CONSTRAINT "purchase_requisition_lines_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition_lines" ADD CONSTRAINT "purchase_requisition_lines_cost_center_id_finance_dimensions_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."finance_dimensions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_requisition_lines_line_uq" ON "purchase_requisition_lines" USING btree ("requisition_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_requisitions_company_number_uq" ON "purchase_requisitions" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "purchase_requisitions_company_status_idx" ON "purchase_requisitions" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_requisitions_po_uq" ON "purchase_requisitions" USING btree ("po_id");--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_requisition_line_id_purchase_requisition_lines_id_fk" FOREIGN KEY ("requisition_line_id") REFERENCES "public"."purchase_requisition_lines"("id") ON DELETE no action ON UPDATE no action;