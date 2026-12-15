-- Plan T-18f (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-116 to D-119): row-level security and grants for dunning runs
-- and letters. A run and its letters are written once, in one transaction, and never changed or deleted: the role gets SELECT and
-- INSERT only, and a trigger refuses UPDATE and DELETE for every role. Not applied to any hosted database.
ALTER TABLE dunning_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dunning_letters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dunning_runs_read ON dunning_runs FOR SELECT TO afe_app USING (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY dunning_runs_insert ON dunning_runs FOR INSERT TO afe_app WITH CHECK (tenant_id = afe_tenant_id() AND afe_company_in_scope(company_id) AND created_by = afe_user_id());
--> statement-breakpoint
CREATE POLICY dunning_letters_read ON dunning_letters FOR SELECT TO afe_app USING (afe_company_in_scope(company_id));
--> statement-breakpoint
CREATE POLICY dunning_letters_insert ON dunning_letters FOR INSERT TO afe_app WITH CHECK (afe_company_in_scope(company_id));
--> statement-breakpoint
GRANT SELECT, INSERT ON dunning_runs, dunning_letters TO afe_app;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON dunning_runs, dunning_letters FROM %I', r);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION o2c_dunning_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'dunning runs and letters are kept as issued; they are never changed or deleted' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER dunning_runs_immutable BEFORE UPDATE OR DELETE ON dunning_runs FOR EACH ROW EXECUTE FUNCTION o2c_dunning_immutable();
--> statement-breakpoint
CREATE TRIGGER dunning_letters_immutable BEFORE UPDATE OR DELETE ON dunning_letters FOR EACH ROW EXECUTE FUNCTION o2c_dunning_immutable();
--> statement-breakpoint
-- A letter belongs to its run's company and to a customer of that company.
CREATE FUNCTION o2c_dunning_letter_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.company_id IS DISTINCT FROM (SELECT company_id FROM dunning_runs WHERE id = NEW.run_id)
     OR NEW.company_id IS DISTINCT FROM (SELECT company_id FROM customers WHERE id = NEW.customer_id) THEN
    RAISE EXCEPTION 'a dunning letter must belong to its run''s company and to a customer of it' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER dunning_letters_guard BEFORE INSERT ON dunning_letters FOR EACH ROW EXECUTE FUNCTION o2c_dunning_letter_guard();
