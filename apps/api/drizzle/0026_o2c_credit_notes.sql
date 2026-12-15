CREATE TABLE "customer_credit_note_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"credit_note_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"invoice_line_id" uuid NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"discount_percent" numeric(7, 4) NOT NULL,
	"tax_code_id" uuid NOT NULL,
	"vat_rate" numeric(7, 4) NOT NULL,
	"net_amount" numeric(18, 3) NOT NULL,
	"vat_amount" numeric(18, 3) NOT NULL,
	"goods_returned" boolean DEFAULT false NOT NULL,
	CONSTRAINT "customer_credit_note_lines_qty_ck" CHECK ("customer_credit_note_lines"."quantity" > 0 AND "customer_credit_note_lines"."net_amount" >= 0 AND "customer_credit_note_lines"."vat_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "customer_credit_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text,
	"invoice_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"credit_date" date NOT NULL,
	"currency" char(3) NOT NULL,
	"reason" text NOT NULL,
	"net_total" numeric(18, 3) NOT NULL,
	"vat_total" numeric(18, 3) NOT NULL,
	"gross_total" numeric(18, 3) NOT NULL,
	"allocated_amount" numeric(18, 3) DEFAULT '0' NOT NULL,
	"status" "p2p_document_status" DEFAULT 'DRAFT' NOT NULL,
	"journal_id" uuid,
	"reversal_journal_id" uuid,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"posted_by" uuid,
	"posted_by_label" text,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_credit_notes_number_ck" CHECK (("customer_credit_notes"."number" IS NULL) = ("customer_credit_notes"."status" IN ('DRAFT', 'CANCELLED'))),
	CONSTRAINT "customer_credit_notes_amounts_ck" CHECK ("customer_credit_notes"."net_total" >= 0 AND "customer_credit_notes"."vat_total" >= 0 AND "customer_credit_notes"."gross_total" = "customer_credit_notes"."net_total" + "customer_credit_notes"."vat_total" AND "customer_credit_notes"."gross_total" > 0 AND "customer_credit_notes"."allocated_amount" >= 0 AND "customer_credit_notes"."allocated_amount" <= "customer_credit_notes"."gross_total")
);
--> statement-breakpoint
ALTER TABLE "receipt_allocations" ALTER COLUMN "receipt_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD COLUMN "credit_note_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_credit_note_lines" ADD CONSTRAINT "customer_credit_note_lines_credit_note_id_customer_credit_notes_id_fk" FOREIGN KEY ("credit_note_id") REFERENCES "public"."customer_credit_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_note_lines" ADD CONSTRAINT "customer_credit_note_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_note_lines" ADD CONSTRAINT "customer_credit_note_lines_invoice_line_id_customer_invoice_lines_id_fk" FOREIGN KEY ("invoice_line_id") REFERENCES "public"."customer_invoice_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_note_lines" ADD CONSTRAINT "customer_credit_note_lines_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_invoice_id_customer_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."customer_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_journal_id_journal_entries_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_reversal_journal_id_journal_entries_id_fk" FOREIGN KEY ("reversal_journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_credit_note_lines_note_line_uq" ON "customer_credit_note_lines" USING btree ("credit_note_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_credit_notes_company_number_uq" ON "customer_credit_notes" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "customer_credit_notes_invoice_idx" ON "customer_credit_notes" USING btree ("invoice_id");--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_credit_note_id_customer_credit_notes_id_fk" FOREIGN KEY ("credit_note_id") REFERENCES "public"."customer_credit_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "receipt_allocations_credit_note_idx" ON "receipt_allocations" USING btree ("credit_note_id");--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_source_ck" CHECK (("receipt_allocations"."receipt_id" IS NULL) <> ("receipt_allocations"."credit_note_id" IS NULL));