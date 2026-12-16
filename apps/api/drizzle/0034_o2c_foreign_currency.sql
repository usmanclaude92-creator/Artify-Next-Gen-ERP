ALTER TABLE "customer_invoices" ADD COLUMN "exchange_rate" numeric(18, 8) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD COLUMN "base_gross" numeric(18, 3);--> statement-breakpoint
ALTER TABLE "sales_orders" ADD COLUMN "exchange_rate" numeric(18, 8) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD COLUMN "base_gross_total" numeric(18, 3);--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD COLUMN "exchange_rate" numeric(18, 8) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_quotations" ADD COLUMN "base_gross_total" numeric(18, 3);