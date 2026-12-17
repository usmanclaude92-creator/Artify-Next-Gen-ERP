CREATE TYPE "public"."received_cheque_status" AS ENUM('HELD', 'DEPOSITED', 'CLEARED', 'BOUNCED', 'RETURNED', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."cheque_status" ADD VALUE 'POST_DATED';--> statement-breakpoint
CREATE TABLE "received_cheques" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"drawer_bank" text NOT NULL,
	"cheque_number" text NOT NULL,
	"currency" char(3) NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"cheque_date" date NOT NULL,
	"received_date" date NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status" "received_cheque_status" DEFAULT 'HELD' NOT NULL,
	"deposit_bank_account_id" uuid,
	"receipt_id" uuid,
	"replaced_by_id" uuid,
	"bounce_date" date,
	"reason" text,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"deposited_by" uuid,
	"deposited_by_label" text,
	"deposited_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_by_label" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "received_cheques_amount_ck" CHECK ("received_cheques"."amount" > 0),
	CONSTRAINT "received_cheques_text_ck" CHECK (length(trim("received_cheques"."drawer_bank")) > 0 AND length(trim("received_cheques"."cheque_number")) > 0)
);
--> statement-breakpoint
DROP INDEX "issued_cheques_payment_uq";--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_deposit_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("deposit_bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_receipt_id_customer_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."customer_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_replaced_by_id_received_cheques_id_fk" FOREIGN KEY ("replaced_by_id") REFERENCES "public"."received_cheques"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_deposited_by_users_id_fk" FOREIGN KEY ("deposited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "received_cheques" ADD CONSTRAINT "received_cheques_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "received_cheques_company_number_uq" ON "received_cheques" USING btree ("company_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "received_cheques_receipt_uq" ON "received_cheques" USING btree ("receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "received_cheques_cheque_uq" ON "received_cheques" USING btree ("company_id","drawer_bank","cheque_number") WHERE "received_cheques"."status" <> 'CANCELLED';--> statement-breakpoint
CREATE INDEX "received_cheques_customer_idx" ON "received_cheques" USING btree ("customer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "issued_cheques_payment_uq" ON "issued_cheques" USING btree ("payment_id") WHERE "issued_cheques"."status" <> 'VOID';