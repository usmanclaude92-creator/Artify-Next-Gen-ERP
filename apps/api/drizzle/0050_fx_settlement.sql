ALTER TABLE "customer_receipts" DROP CONSTRAINT "customer_receipts_amounts_ck";--> statement-breakpoint
ALTER TABLE "customer_receipts" ADD COLUMN "foreign_currency" char(3);--> statement-breakpoint
ALTER TABLE "customer_receipts" ADD COLUMN "foreign_amount" numeric(18, 3);--> statement-breakpoint
ALTER TABLE "customer_receipts" ADD COLUMN "exchange_rate" numeric(18, 8) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_receipts" ADD COLUMN "planned_allocations" jsonb;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD COLUMN "base_amount" numeric(18, 3);--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD COLUMN "base_amount" numeric(18, 3);--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD COLUMN "foreign_currency" char(3);--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD COLUMN "foreign_amount" numeric(18, 3);--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD COLUMN "exchange_rate" numeric(18, 8) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_receipts" ADD CONSTRAINT "customer_receipts_foreign_currency_currencies_code_fk" FOREIGN KEY ("foreign_currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_foreign_currency_currencies_code_fk" FOREIGN KEY ("foreign_currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_receipts" ADD CONSTRAINT "customer_receipts_foreign_ck" CHECK (("customer_receipts"."foreign_currency" IS NULL) = ("customer_receipts"."foreign_amount" IS NULL) AND "customer_receipts"."exchange_rate" > 0 AND ("customer_receipts"."foreign_amount" IS NULL OR "customer_receipts"."foreign_amount" > 0));--> statement-breakpoint
ALTER TABLE "customer_receipts" ADD CONSTRAINT "customer_receipts_amounts_ck" CHECK ("customer_receipts"."amount" > 0 AND "customer_receipts"."allocated_amount" >= 0 AND "customer_receipts"."allocated_amount" <= coalesce("customer_receipts"."foreign_amount", "customer_receipts"."amount"));--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_foreign_ck" CHECK (("supplier_payments"."foreign_currency" IS NULL) = ("supplier_payments"."foreign_amount" IS NULL) AND "supplier_payments"."exchange_rate" > 0 AND ("supplier_payments"."foreign_amount" IS NULL OR "supplier_payments"."foreign_amount" > 0));