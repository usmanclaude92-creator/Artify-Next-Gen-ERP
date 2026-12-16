-- ROLLBACK for migration 0033_crm_guards_rls (plan T-18g). Run by hand with the owner's approval, BEFORE the 0032 down script.
-- Removes the CRM policies, grants and guards. The tables and their rows stay. Also delete the 0033 row from
-- drizzle.__drizzle_migrations.
DROP TRIGGER IF EXISTS crm_activities_guard ON crm_activities;
DROP TRIGGER IF EXISTS crm_opportunities_lead_fixed ON crm_opportunities;
DROP TRIGGER IF EXISTS crm_opportunities_guard ON crm_opportunities;
DROP TRIGGER IF EXISTS crm_leads_guard ON crm_leads;
DROP FUNCTION IF EXISTS crm_activity_guard();
DROP FUNCTION IF EXISTS crm_opportunity_lead_fixed();
DROP FUNCTION IF EXISTS crm_opportunity_guard();
DROP FUNCTION IF EXISTS crm_lead_guard();
DROP POLICY IF EXISTS crm_leads_read ON crm_leads;
DROP POLICY IF EXISTS crm_leads_insert ON crm_leads;
DROP POLICY IF EXISTS crm_leads_update ON crm_leads;
DROP POLICY IF EXISTS crm_opportunities_read ON crm_opportunities;
DROP POLICY IF EXISTS crm_opportunities_insert ON crm_opportunities;
DROP POLICY IF EXISTS crm_opportunities_update ON crm_opportunities;
DROP POLICY IF EXISTS crm_activities_read ON crm_activities;
DROP POLICY IF EXISTS crm_activities_insert ON crm_activities;
DROP POLICY IF EXISTS crm_activities_update ON crm_activities;
ALTER TABLE crm_leads DISABLE ROW LEVEL SECURITY;
ALTER TABLE crm_opportunities DISABLE ROW LEVEL SECURITY;
ALTER TABLE crm_activities DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afe_app') THEN
    REVOKE ALL ON crm_leads, crm_opportunities, crm_activities FROM afe_app;
  END IF;
END $$;
