# Tenant and company isolation with row-level security (plan T-09)

Status: **implemented in code and tests; the migration is PROPOSED and has not been applied to any hosted database.** The Supabase project
`Ecosystem` is untouched and empty. Production sign-in stays off. Applying the migration needs the owner's explicit approval (section 7).

## 1. Audit of what exists (VERIFIED, 2026-12)

| Item | Finding |
| --- | --- |
| Tables (10, migrations 0000 to 0002) | `tenants`, `users`, `companies`, `memberships`, `fiscal_periods`, `number_series`, `audit_log`, `idempotency_keys`, `attachments`, `currencies`. Tenant-scoped by `tenant_id`: users, companies, audit_log, idempotency_keys, attachments. Company-scoped by `company_id`: memberships, fiscal_periods, number_series, audit_log (nullable), attachments (nullable) |
| Before T-09 | Isolation only by `WHERE tenant_id = ...` in application queries; **no RLS**; one database role for everything |
| API routes | `GET /healthz` (public); `GET /v1/me`, `GET/POST /v1/companies`, `PATCH /v1/companies/:id`, `GET /v1/audit-log` |
| Company scoping | `X-Company-Id` is accepted only for a company in the user's memberships (organisation administrators: any company of their tenant), checked in `authenticate()` |
| Repositories | Only Finance has one (browser side); it sends `X-Company-Id`. The API has no Finance endpoint yet |
| Branches | **No `branches` table and no branch column anywhere** |

## 2. Design

```
request -> authenticate()  (privileged connection: tenant, user, memberships; RLS does not apply)
        -> withRls(session): BEGIN; set_config('app.tenant_id' | 'app.user_id' | 'app.is_tenant_admin' | 'app.company_ids' | 'app.company_id', ..., local);
                             SET LOCAL ROLE afe_app;   -- cannot bypass RLS
                             handler queries ...;  COMMIT
```

- The context comes only from the **server-authorised session**: memberships from the database, the active company only if it passed the membership check. Nothing the browser sends is trusted.
- `afe_app` is `NOLOGIN NOSUPERUSER NOBYPASSRLS`, owns nothing, has no DELETE or TRUNCATE, and can write only `companies` (administrators), `audit_log` and `attachments` (insert) and `number_series.next_value`.
- **Fail closed:** missing or empty context makes every policy false. A non-administrator with no active company sees no company-scoped data. The API refuses to start if the role or RLS is missing (`assertRlsReady`).
- A test fails if any table in `public` lacks RLS, so a future table cannot ship unprotected.

## 3. Policies (migration `0003_rls_tenant_isolation.sql`)

| Table | afe_app may | Rule |
| --- | --- | --- |
| currencies | read | reference data |
| tenants | read | own tenant |
| users | read | administrator: tenant users; others: themselves |
| companies | read; insert/update (administrator) | administrator: tenant companies; others: member companies |
| memberships | read | own rows; administrator: tenant companies' rows |
| fiscal_periods, number_series | read (number_series: update `next_value`) | company in scope |
| audit_log | read, insert | tenant-wide rows (no company): administrators; company rows: company in scope. No update or delete (also blocked by trigger) |
| attachments | read, insert | company files: company in scope; tenant-level files: administrators and the uploader |
| idempotency_keys | nothing | RLS on, no policy; the API uses it on the privileged connection, keys private to the user |

"Company in scope" = the company is visible to the user **and** is the active company (an organisation administrator with no active company
sees all companies of their tenant).

## 4. Branch isolation

**Not implemented and not invented.** There is no branch data model. Proposed (needs approval, D-02 area): a `branches` table (`company_id`,
`code`, `name`), a nullable `branch_id` on company documents, a `memberships.branch_ids` or `user_branches` table, and an `afe_branch_in_scope()`
function next to `afe_company_in_scope()`. Open question: are branch restrictions mandatory per user or an optional filter?

## 5. Security review

| Threat | Result |
| --- | --- |
| Direct API call with another company's id | `403 company_not_allowed` (session) and zero rows (database) |
| Forged `companyId` query filter | Ignored for non-administrators; RLS returns only in-scope rows |
| Other organisation's company id as `X-Company-Id` | Refused; and RLS shows nothing even for an administrator |
| Application bug that forgets a `WHERE` | RLS still limits rows to the session's tenant and companies |
| Write into another tenant or company | Policy violation (`WITH CHECK`) or zero rows |
| Delete or rewrite audit rows, delete companies | `permission denied` for `afe_app`; trigger on audit_log |
| Replay another user's idempotent response | Keys are scoped to the user |
| Supabase `anon`/`authenticated` roles via the Data API | Migration revokes their access; RLS has no policy for them |
| Missing context | No rows |

**Residual risks (not eliminated):**
1. **Context spoofing by injected SQL.** Request settings are ordinary session settings; SQL running as `afe_app` inside a request could call `set_config`. The code uses parameterised Drizzle queries only; never build SQL from request data. A signed-context design is a possible hardening.
2. **The privileged connection bypasses RLS** (authentication lookups, migrations, seeding, idempotency). A compromised API process is a compromise of the tenant data. Use separate narrow login roles per purpose later.
3. **Table owner is not `FORCE`d**, by design, so the privileged connection can work.
4. **Supabase specifics unverified** (the project is empty): the connecting role must be allowed to create and `SET ROLE` to `afe_app`; transaction-mode pooling is compatible because only `SET LOCAL` and transaction-local settings are used. Rehearse on a disposable Supabase project or branch first.
5. **Performance** of the `companies` sub-select in policies is untested at volume (indexes exist on memberships).
6. **Rules that are uncertain** (restrictive defaults, to confirm with the owner): users see only themselves unless administrator; attachments without a company; whether auditors (ADMIN permission, not tenant administrators) may read tenant-wide audit rows (today: no).
7. Platform roles other than `anon`/`authenticated` (for example `service_role`) bypass RLS by design; never expose that key.
8. Future tables and routes must be added to the policies, the grants, `RLS_TABLES` and the tests.

## 6. Tests (`apps/api/src/rls.test.ts`, 24 tests)

Database level, as the restricted role: tenant isolation in every table; company isolation, forged active company, another organisation's company; fail-closed without an active company and with no context; administrator scope; writes into other tenants or companies; no delete, truncate or audit rewrite; column-limited number-series update; idempotency table out of reach; start-up check; RLS on every table. API level: another organisation's administrator cannot list, patch or read audit data of the demo organisation; the demo administrator is unaffected; idempotency keys private per user. Weakening two policies on purpose made 8 tests fail.
CI also runs the API tests on PostgreSQL 16, where the same role mechanism is exercised on a real server.

## 7. Applying it (needs owner approval; not done)

1. Review this document and the SQL. Decide D-02 (hosting/region/plan) and the uncertain rules above.
2. Rehearse on a disposable PostgreSQL 17 database (same major version as Supabase): run migrations 0000 to 0003 with the same connecting role.
3. On Supabase: confirm role creation rights, back up (paid plan), apply via the one migration runner (`AUTO_MIGRATE` or `npm run api:migrate`), run `assertRlsReady`, run the isolation tests against it.
4. Rollback: `0003` only adds a role, functions, policies and grants; the hand-run script `apps/api/rollback/0003_rls_tenant_isolation.down.sql` drops the policies and functions, disables RLS, revokes the grants and leaves the (unused) role; it is tested by `rlsRollback.test.ts`. It does not restore the privileges revoked from `anon`/`authenticated` and is not part of the drizzle journal. Stop the T-09 API first: it refuses to start without RLS.
5. Start-up check: `assertRlsReady` also tries `SET ROLE afe_app` in a rolled-back transaction, so a connecting role that was not granted `afe_app` stops the API at start instead of failing every request.


## Addendum: migration 0004 (default privileges, owner-approved item)

`0004_default_privileges.sql` removes Supabase's default grants of future tables, sequences and functions to `anon` and `authenticated` for the connecting role, so a new AFE table is closed to the Data API unless a migration opens it on purpose. It cannot change objects created by `supabase_admin`. It is applied with the same runner as 0003, is not applied to any hosted database, and its manual rollback note is `apps/api/rollback/0004_default_privileges.down.sql`. Test: `rls.test.ts` (emulates the Supabase defaults, runs the migration, creates a table and checks the roles have no privilege).

## Addendum: approval_requests (T-14)

Migrations 0005 and 0006 add the `approval_requests` table and its RLS (policy per command, column-limited UPDATE, no DELETE), the 11th RLS table. See `docs/security/approval-workflow.md`. Rollback: `rollback/0006_approval_requests_rls.down.sql` before the 0003 script.
