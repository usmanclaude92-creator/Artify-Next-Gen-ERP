CREATE TYPE "public"."inspection_status" AS ENUM('NOT_REQUIRED', 'PENDING', 'INSPECTED');--> statement-breakpoint
CREATE TYPE "public"."po_line_type" AS ENUM('GOODS', 'SERVICE');--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD COLUMN "inspection" "inspection_status" DEFAULT 'NOT_REQUIRED' NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD COLUMN "inspection_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD COLUMN "inspected_by" uuid;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD COLUMN "inspected_by_label" text;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD COLUMN "inspected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "line_type" "po_line_type" DEFAULT 'GOODS' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "inspection_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "closed_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "closed_by_label" text;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "close_reason" text;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_inspected_by_users_id_fk" FOREIGN KEY ("inspected_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_inspection_ck" CHECK (NOT ("purchase_order_lines"."line_type" = 'SERVICE' AND "purchase_order_lines"."inspection_required"));