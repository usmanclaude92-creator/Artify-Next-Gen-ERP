CREATE TABLE "dunning_letters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"level" smallint NOT NULL,
	"oldest_days_overdue" integer NOT NULL,
	"overdue_amount" numeric(18, 3) NOT NULL,
	"unapplied_credit" numeric(18, 3) NOT NULL,
	"items" jsonb NOT NULL,
	CONSTRAINT "dunning_letters_level_ck" CHECK ("dunning_letters"."level" BETWEEN 1 AND 3 AND "dunning_letters"."oldest_days_overdue" > 0 AND "dunning_letters"."overdue_amount" > 0 AND "dunning_letters"."unapplied_credit" >= 0)
);
--> statement-breakpoint
CREATE TABLE "dunning_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"as_of" date NOT NULL,
	"currency" char(3) NOT NULL,
	"letter_count" integer NOT NULL,
	"overdue_total" numeric(18, 3) NOT NULL,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dunning_runs_totals_ck" CHECK ("dunning_runs"."letter_count" >= 0 AND "dunning_runs"."overdue_total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "dunning_letters" ADD CONSTRAINT "dunning_letters_run_id_dunning_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."dunning_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_letters" ADD CONSTRAINT "dunning_letters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_letters" ADD CONSTRAINT "dunning_letters_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_runs" ADD CONSTRAINT "dunning_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_runs" ADD CONSTRAINT "dunning_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_runs" ADD CONSTRAINT "dunning_runs_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_runs" ADD CONSTRAINT "dunning_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dunning_letters_run_customer_uq" ON "dunning_letters" USING btree ("run_id","customer_id");--> statement-breakpoint
CREATE INDEX "dunning_letters_customer_idx" ON "dunning_letters" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dunning_runs_company_number_uq" ON "dunning_runs" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "dunning_runs_company_idx" ON "dunning_runs" USING btree ("company_id","as_of");