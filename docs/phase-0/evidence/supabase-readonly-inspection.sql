-- Read-only inspection of the Supabase project chosen for AFE. Run in the Supabase SQL editor, or approve a notebook for the assistant.
-- None of these statements changes data or settings. Do not paste results that contain keys or passwords.

-- 1. Tables outside system schemas, with row-level security flag
select schemaname, tablename, rowsecurity
from pg_tables
where schemaname not in ('pg_catalog', 'information_schema', 'auth', 'storage', 'realtime', 'vault', 'extensions', 'graphql', 'graphql_public', 'pgbouncer', 'supabase_functions', 'net')
order by 1, 2;

-- 2. Row-level security policies
select schemaname, tablename, policyname, cmd, roles, qual, with_check from pg_policies order by 1, 2, 3;

-- 3. Migration history (table exists when the Supabase CLI or Drizzle migrator was used)
select * from supabase_migrations.schema_migrations order by 1;
select * from drizzle.__drizzle_migrations order by 1;

-- 4. Extensions, roles and grants that expose tables through the Data API
select extname, extversion from pg_extension order by 1;
select rolname, rolsuper, rolbypassrls, rolcanlogin from pg_roles where rolname !~ '^pg_' order by 1;
select grantee, table_schema, table_name, privilege_type
from information_schema.role_table_grants
where grantee in ('anon', 'authenticated') and table_schema = 'public' order by 2, 3, 1;

-- 5. Indexes and size
select schemaname, tablename, indexname from pg_indexes where schemaname = 'public' order by 1, 2, 3;
select pg_size_pretty(pg_database_size(current_database())) as database_size;

-- 6. Auth users count (no personal data returned)
select count(*) as auth_users from auth.users;
