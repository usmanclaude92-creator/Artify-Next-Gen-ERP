CREATE TYPE "public"."crm_activity_type" AS ENUM('CALL', 'MEETING', 'EMAIL', 'TASK');--> statement-breakpoint
CREATE TYPE "public"."crm_lead_status" AS ENUM('NEW', 'QUALIFIED', 'CONVERTED', 'DISQUALIFIED');--> statement-breakpoint
CREATE TYPE "public"."crm_opportunity_stage" AS ENUM('PROSPECTING', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST');--> statement-breakpoint
CREATE TABLE "crm_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"activity_type" "crm_activity_type" NOT NULL,
	"subject" text NOT NULL,
	"due_date" date NOT NULL,
	"lead_id" uuid,
	"opportunity_id" uuid,
	"customer_id" uuid,
	"completed_on" date,
	"outcome" text DEFAULT '' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_activities_link_ck" CHECK (num_nonnulls("crm_activities"."lead_id", "crm_activities"."opportunity_id", "crm_activities"."customer_id") >= 1),
	CONSTRAINT "crm_activities_subject_ck" CHECK (length(trim("crm_activities"."subject")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"organisation" text NOT NULL,
	"contact_name" text NOT NULL,
	"contact_email" text DEFAULT '' NOT NULL,
	"contact_phone" text DEFAULT '' NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"estimated_value" numeric(18, 3) DEFAULT '0' NOT NULL,
	"status" "crm_lead_status" DEFAULT 'NEW' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"opportunity_id" uuid,
	"disqualify_reason" text,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_leads_value_ck" CHECK ("crm_leads"."estimated_value" >= 0),
	CONSTRAINT "crm_leads_converted_ck" CHECK (("crm_leads"."status" = 'CONVERTED') = ("crm_leads"."opportunity_id" IS NOT NULL)),
	CONSTRAINT "crm_leads_disqualified_ck" CHECK ("crm_leads"."status" <> 'DISQUALIFIED' OR length(trim("crm_leads"."disqualify_reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_opportunities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"customer_id" uuid,
	"prospect_name" text DEFAULT '' NOT NULL,
	"lead_id" uuid,
	"currency" char(3) NOT NULL,
	"amount" numeric(18, 3) DEFAULT '0' NOT NULL,
	"probability" smallint DEFAULT 10 NOT NULL,
	"stage" "crm_opportunity_stage" DEFAULT 'PROSPECTING' NOT NULL,
	"expected_close_date" date,
	"quotation_id" uuid,
	"lost_reason" text,
	"closed_on" date,
	"created_by" uuid NOT NULL,
	"created_by_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_opportunities_amount_ck" CHECK ("crm_opportunities"."amount" >= 0 AND "crm_opportunities"."probability" BETWEEN 0 AND 100),
	CONSTRAINT "crm_opportunities_party_ck" CHECK ("crm_opportunities"."customer_id" IS NOT NULL OR length(trim("crm_opportunities"."prospect_name")) > 0),
	CONSTRAINT "crm_opportunities_won_ck" CHECK ("crm_opportunities"."stage" <> 'WON' OR "crm_opportunities"."customer_id" IS NOT NULL),
	CONSTRAINT "crm_opportunities_lost_ck" CHECK ("crm_opportunities"."stage" <> 'LOST' OR length(trim("crm_opportunities"."lost_reason")) > 0),
	CONSTRAINT "crm_opportunities_closed_ck" CHECK (("crm_opportunities"."stage" IN ('WON', 'LOST')) = ("crm_opportunities"."closed_on" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_lead_id_crm_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_opportunity_id_crm_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."crm_opportunities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_opportunity_id_crm_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."crm_opportunities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_lead_id_crm_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."crm_leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_currency_currencies_code_fk" FOREIGN KEY ("currency") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_quotation_id_sales_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."sales_quotations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunities_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_activities_company_due_idx" ON "crm_activities" USING btree ("company_id","due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_leads_company_number_uq" ON "crm_leads" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "crm_leads_company_status_idx" ON "crm_leads" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_leads_opportunity_uq" ON "crm_leads" USING btree ("opportunity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_opportunities_company_number_uq" ON "crm_opportunities" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "crm_opportunities_company_stage_idx" ON "crm_opportunities" USING btree ("company_id","stage");--> statement-breakpoint
CREATE INDEX "crm_opportunities_customer_idx" ON "crm_opportunities" USING btree ("customer_id");