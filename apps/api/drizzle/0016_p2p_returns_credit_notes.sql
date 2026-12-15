CREATE TYPE "public"."supplier_note_kind" AS ENUM('CREDIT_NOTE', 'DEBIT_NOTE');--> statement-breakpoint
CREATE TABLE "purchase_return_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"receipt_line_id" uuid NOT NULL,
	"po_line_id" uuid NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"value" numeric(18, 3) DEFAULT '0' NOT NULL,
	CONSTRAINT "purchase_return_lines_qty_ck" CHECK ("purchase_return_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"po_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"return_date" date NOT NULL,
	"reason" text NOT NULL,
	"status" "p2p_document_status" DEFAULT 'DRAFT' NOT NULL,
	"journal_id" uuid,
	"reversal_journal_id" uuid,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"posted_by" uuid,
	"posted_by_label" text,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_returns_reason_ck" CHECK (length(trim("purchase_returns"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_credit_note_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"note_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"invoice_line_id" uuid NOT NULL,
	"po_line_id" uuid NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"tax_code_id" uuid NOT NULL,
	"vat_rate" numeric(7, 4) NOT NULL,
	"net_amount" numeric(18, 3) NOT NULL,
	"vat_amount" numeric(18, 3) NOT NULL,
	"clearing" numeric(18, 3) DEFAULT '0' NOT NULL,
	CONSTRAINT "supplier_credit_note_lines_amounts_ck" CHECK ("supplier_credit_note_lines"."quantity" >= 0 AND "supplier_credit_note_lines"."net_amount" >= 0 AND "supplier_credit_note_lines"."vat_amount" >= 0 AND ("supplier_credit_note_lines"."quantity" > 0 OR "supplier_credit_note_lines"."net_amount" > 0))
);
--> statement-breakpoint
CREATE TABLE "supplier_credit_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"kind" "supplier_note_kind" NOT NULL,
	"supplier_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"po_id" uuid NOT NULL,
	"supplier_document_no" text DEFAULT '' NOT NULL,
	"document_date" date NOT NULL,
	"posting_date" date NOT NULL,
	"currency" char(3) NOT NULL,
	"reason" text NOT NULL,
	"stated_net" numeric(18, 3) NOT NULL,
	"stated_vat" numeric(18, 3) NOT NULL,
	"stated_gross" numeric(18, 3) NOT NULL,
	"status" "p2p_document_status" DEFAULT 'DRAFT' NOT NULL,
	"journal_id" uuid,
	"reversal_journal_id" uuid,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"posted_by" uuid,
	"posted_by_label" text,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_credit_notes_amounts_ck" CHECK ("supplier_credit_notes"."stated_net" >= 0 AND "supplier_credit_notes"."stated_vat" >= 0 AND "supplier_credit_notes"."stated_gross" > 0 AND "supplier_credit_notes"."stated_gross" = "supplier_credit_notes"."stated_net" + "supplier_credit_notes"."stated_vat"),
	CONSTRAINT "supplier_credit_notes_document_ck" CHECK ("supplier_credit_notes"."kind" = 'DEBIT_NOTE' OR length(trim("supplier_credit_notes"."supplier_document_no")) > 0),
	CONSTRAINT "supplier_credit_notes_reason_ck" CHECK (length(trim("supplier_credit_notes"."reason")) > 0)
);
--> statement-breakpoint
ALTER TABLE "ap_open_items" ALTER COLUMN "invoice_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ap_open_items" ADD COLUMN "credit_note_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_return_id_purchase_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."purchase_returns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_receipt_line_id_goods_receipt_lines_id_fk" FOREIGN KEY ("receipt_line_id") REFERENCES "public"."goods_receipt_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_po_line_id_purchase_order_lines_id_fk" FOREIGN KEY ("po_line_id") REFERENCES "public"."purchase_order_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_journal_id_journal_entries_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_reversal_journal_id_journal_entries_id_fk" FOREIGN KEY ("reversal_journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_note_lines" ADD CONSTRAINT "supplier_credit_note_lines_note_id_supplier_credit_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."supplier_credit_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_note_lines" ADD CONSTRAINT "supplier_credit_note_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_note_lines" ADD CONSTRAINT "supplier_credit_note_lines_invoice_line_id_supplier_invoice_lines_id_fk" FOREIGN KEY ("invoice_line_id") REFERENCES "public"."supplier_invoice_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_note_lines" ADD CONSTRAINT "supplier_credit_note_lines_po_line_id_purchase_order_lines_id_fk" FOREIGN KEY ("po_line_id") REFERENCES "public"."purchase_order_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_note_lines" ADD CONSTRAINT "supplier_credit_note_lines_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_invoice_id_supplier_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."supplier_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_journal_id_journal_entries_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_reversal_journal_id_journal_entries_id_fk" FOREIGN KEY ("reversal_journal_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_notes" ADD CONSTRAINT "supplier_credit_notes_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_return_lines_return_line_uq" ON "purchase_return_lines" USING btree ("return_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_returns_company_number_uq" ON "purchase_returns" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "purchase_returns_receipt_idx" ON "purchase_returns" USING btree ("receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_credit_note_lines_note_line_uq" ON "supplier_credit_note_lines" USING btree ("note_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_credit_notes_company_number_uq" ON "supplier_credit_notes" USING btree ("company_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_credit_notes_supplier_no_uq" ON "supplier_credit_notes" USING btree ("company_id","supplier_id","supplier_document_no") WHERE "supplier_credit_notes"."kind" = 'CREDIT_NOTE' AND "supplier_credit_notes"."status" <> 'CANCELLED';--> statement-breakpoint
CREATE INDEX "supplier_credit_notes_invoice_idx" ON "supplier_credit_notes" USING btree ("invoice_id");--> statement-breakpoint
ALTER TABLE "ap_open_items" ADD CONSTRAINT "ap_open_items_credit_note_id_supplier_credit_notes_id_fk" FOREIGN KEY ("credit_note_id") REFERENCES "public"."supplier_credit_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ap_open_items_credit_note_uq" ON "ap_open_items" USING btree ("credit_note_id");--> statement-breakpoint
ALTER TABLE "ap_open_items" ADD CONSTRAINT "ap_open_items_source_ck" CHECK (("ap_open_items"."invoice_id" IS NULL) <> ("ap_open_items"."credit_note_id" IS NULL));