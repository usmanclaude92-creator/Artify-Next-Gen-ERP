-- Read-only snapshot of the T-09 state of a database. Run before and after each rehearsal step and diff the outputs.
-- psql "$DATABASE_URL" -X -A -t -f apps/api/rehearsal/state.sql
select 'role afe_app: ' || coalesce((select format('exists login=%s super=%s bypassrls=%s', rolcanlogin, rolsuper, rolbypassrls) from pg_roles where rolname = 'afe_app'), 'missing');
select 'connecting role: ' || current_user || ' super=' || (select rolsuper::text from pg_roles where rolname = current_user) || ' member_of_afe_app=' || case when exists (select 1 from pg_roles where rolname = 'afe_app') then pg_has_role(current_user, 'afe_app', 'member')::text else 'n/a' end;
select 'tables with RLS: ' || coalesce(string_agg(c.relname, ',' order by c.relname), '(none)') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity;
select 'tables without RLS: ' || coalesce(string_agg(c.relname, ',' order by c.relname), '(none)') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
select 'policies: ' || count(*) from pg_policies where schemaname = 'public';
select 'afe_ functions: ' || count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'afe\_%';
select 'afe_app table privileges: ' || count(*) from information_schema.role_table_grants where grantee = 'afe_app' and table_schema = 'public';
select 'anon/authenticated table privileges in public: ' || count(*) from information_schema.role_table_grants where grantee in ('anon', 'authenticated') and table_schema = 'public';
select 'migrations applied: ' || case when to_regclass('drizzle.__drizzle_migrations') is null then 'no journal' else (xpath('/row/c/text()', query_to_xml('select count(*) as c from drizzle.__drizzle_migrations', false, true, '')))[1]::text end;
select 'row counts: ' || case when to_regclass('public.tenants') is null then 'no tables' else (xpath('/row/c/text()', query_to_xml('select (select count(*) from tenants) || '' tenants, '' || (select count(*) from companies) || '' companies, '' || (select count(*) from audit_log) || '' audit rows'' as c', false, true, '')))[1]::text end;
