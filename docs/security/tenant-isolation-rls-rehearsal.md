# T-09 rehearsal readiness: migration 0003 on a scratch Supabase project

State snapshot script `apps/api/rehearsal/state.sql` was checked on the embedded database only (baseline and migrated output match the expectations below).
Status: **not started, waiting for owner actions (section 1).** Nothing here has been run against any Supabase project.
Applies to PR #7 only. Never run any of this against `Ecosystem` or production.

## 0. One-command version (laptop)
`bash apps/api/rehearsal/run-rehearsal.sh` applies every migration, seeds the demo data, runs the serial isolation tests, checks the start-up and revoked-role behaviour and missing or invalid context, and compares the state with `apps/api/rehearsal/expected-state.txt`, printing PASS or FAIL per check. With `--rollback` (it asks you to type ROLLBACK) it removes the whole security layer, the 24 migrations in `apps/api/rehearsal/security-layer.txt`, with the reviewed down scripts newest first, checks it is gone and that the data is unchanged, applies the up files again and requires an identical fingerprint (`apps/api/rehearsal/fingerprint.sql`: policies, functions, triggers, privileges, columns). The same cycle is proven on the embedded database by `src/rlsReapply.test.ts`. Tables are never dropped. The script refuses any database whose connection string does not contain the Ecosystem project ref. It has not been run against a hosted database.

## 1. Owner actions (all required)

| # | Action | Why |
|---|---|---|
| O-1 | Create a **new, separate, disposable** Supabase project, e.g. `afe-rls-rehearsal`. Region: same as Ecosystem (Mumbai) so the pooler behaviour matches; Postgres major version 17. Free plan is enough. | The rehearsal needs a real Supabase cluster (its own roles, pooler, platform grants). **The Free plan allows two active projects**, so `Ecosystem` plus this one is the limit; do not create a third. |
| O-2 | Choose where the commands run: **(a)** your own computer (recommended), or **(b)** a session environment that can open raw TCP to the database (see section 3). | This session reaches the internet only through an HTTPS proxy; PostgreSQL is not HTTPS, so it very likely cannot connect. Unconfirmed until tried. |
| O-3 | Copy the scratch project's **session pooler** connection string (Project, Connect) and, if the TLS step in section 3 needs it, its CA certificate. Hand it to the commands as an environment variable only. | Credentials never go in the repository or in chat. |
| O-4 | Approve each of: running migration 0003, running the rollback script, and re-running 0003 **on the scratch project only**. | Required by the T-09 safeguards. |
| O-5 | After the rehearsal, delete the project (section 6). | No lingering database. |

## 2. Requirements and credentials

- Disposable project, empty (no tables yet), Postgres 17, database password generated for this rehearsal only.
- Credentials needed: **only** the scratch database connection string (user `postgres.<scratch-ref>` and its password). Do not use or paste the project's `service_role` key, the anon key, any Vercel token, or anything from `Ecosystem` or production.
- Secure configuration: keep the string in a shell variable on the machine that runs the commands, never in a file in the repository (`.env*` is gitignored except `.env.example`):
  `read -rs DATABASE_URL && export DATABASE_URL` (paste, Enter). Add `?sslmode=require` if absent.
- If a session environment is used instead, save it with the secure credential form for the exact database host; do not put it in an environment variable or setup script (both are stored in plain text).

## 3. Database role, network and connection settings

- **Role the API uses today (VERIFIED in code):** one role. `connect(DATABASE_URL)` (`apps/api/src/db/connect.ts`) opens one `pg.Pool`; the same URL is used by `npm run api:migrate`, `AUTO_MIGRATE` and the running API. There is no separate migration role. On Supabase this is the `postgres` role (not a superuser; has CREATEROLE and CREATEDB; owns the tables). Per request the API runs `SET LOCAL ROLE afe_app` inside a transaction. Migration 0003 runs `GRANT afe_app TO current_user`, so the migration role and the API role **must be the same** (they are, unless `DATABASE_URL` is changed between steps).
- **Connection type:** use the **session pooler**, host `aws-0-<region>.pooler.supabase.com`, port **5432**, user `postgres.<scratch-ref>`. It is IPv4, supports DDL and `SET ROLE`, and is what the API would use from a host without IPv6. The direct connection `db.<ref>.supabase.co:5432` is IPv6-only on the Free plan.
- **Second pass, transaction pooler (port 6543):** repeat only the API start-up and `withRls` checks (section 5, steps 4 and 7) to prove the transaction-local context works there. Do not run migrations through port 6543.
- **TLS:** Supabase requires TLS. If `pg` reports a self-signed certificate chain, download the project CA certificate (Project settings, Database, SSL configuration) and run with `NODE_EXTRA_CA_CERTS=/path/to/ca.crt`. Never set `NODE_TLS_REJECT_UNAUTHORIZED=0`.
- **Outbound network:** TCP to the pooler host on 5432 (and 6543). From this container only HTTPS is available through the proxy, so run it on your computer. If you want a session to run it, the environment must allow that host and a raw TCP route; request it with the environment tools, and expect it may be refused.
- **No change** to the CSP, Vercel, Ecosystem or production is needed for the rehearsal: the API runs locally and the browser is not involved.

## 4. Prerequisites on the machine

```bash
git fetch origin feature/t09-tenant-isolation-rls && git checkout feature/t09-tenant-isolation-rls
bun install --frozen-lockfile
export AUTH_DEV_SECRET='rehearsal-only-secret-with-32-chars-minimum!'   # local, never the production value
read -rs DATABASE_URL && export DATABASE_URL          # scratch project only; echo "$DATABASE_URL" | sed 's#//[^@]*@#//***@#' to check which host
mkdir -p rehearsal-logs                               # evidence; keep out of git
S="psql $DATABASE_URL -X -A -t -f apps/api/rehearsal/state.sql"
```

Confirm you are on the scratch project before every destructive step: `psql "$DATABASE_URL" -c "select current_database(), inet_server_addr()"` and compare the host with the dashboard.

## 5. Rehearsal steps (each logs to `rehearsal-logs/`)

Expected results are in the right-hand column. Any difference is a FAIL: stop, keep the log, report it.

| Step | Command | Expected |
|---|---|---|
| 0 Baseline | `$S \| tee rehearsal-logs/00-baseline.txt` | no `afe_app`, no policies, journal absent or empty |
| 1 Apply every migration, 0000 to the latest (the same role as the API) | `npm run api:migrate 2>&1 \| tee rehearsal-logs/01-migrate.txt; $S \| tee rehearsal-logs/01-state.txt` | exit 0; the state equals `apps/api/rehearsal/expected-state.txt` (every table has RLS, all policies, functions and privileges, all migrations applied); `afe_app` exists with login=f, super=f, bypassrls=f |
| 2 Demo data | `npm run api:seed 2>&1 \| tee rehearsal-logs/02-seed.txt` | exit 0 (tenant `demo` and its companies) |
| 3 Direct isolation tests on the scratch cluster | `TEST_DATABASE_URL="$DATABASE_URL" npx vitest run --root apps/api --fileParallelism=false 2>&1 \| tee rehearsal-logs/03-tests.txt` | all pass. Note below about this step |
| 4 Start-up check, healthy | `AUTO_MIGRATE=false PORT=3100 npm run api:dev 2>&1 \| tee rehearsal-logs/04-start-ok.txt` (stop with Ctrl+C after "listening") | starts; no RLS error |
| 5 Revoked role | `psql "$DATABASE_URL" -c 'revoke afe_app from postgres'`, then repeat step 4 into `05-start-revoked.txt`; then `psql "$DATABASE_URL" -c 'grant afe_app to postgres'` | start-up fails with "cannot switch to afe_app (SET ROLE failed)"; after the grant it starts again |
| 6 Missing and invalid context | covered by `rls.test.ts` in step 3 (no context returns no rows; malformed id rejected; forged company). Also run by hand: `psql "$DATABASE_URL" -c "set role afe_app; select count(*) from companies; select set_config('app.tenant_id','not-a-uuid',false); select count(*) from companies;"` | first count 0 (no context); second query errors on the uuid cast (fails closed) |
| 7 Transaction pooler | repeat step 4 with the port 6543 string | starts; `GET /v1/me` with a dev token (`npm run dev-token -w @artify/api`) returns the demo companies |
| 8 Rollback | `psql "$DATABASE_URL" --single-transaction -f apps/api/rollback/0003_rls_tenant_isolation.down.sql 2>&1 \| tee rehearsal-logs/08-rollback.txt; $S \| tee rehearsal-logs/08-state.txt` | 0 policies, 0 afe_ functions, no tables with RLS, `afe_app` role still present with 0 table privileges, row counts identical to step 2; `anon/authenticated` privileges still 0 (intentionally not restored) |
| 9 API refuses to start without RLS | repeat step 4 into `09-start-rolledback.txt` | fails: "Row-level security is not enabled on ..." |
| 10 Journal cleanup | `psql "$DATABASE_URL" -c 'select id, hash, created_at from drizzle.__drizzle_migrations order by id desc limit 1'` then `delete ... where id = <that id>` (the 0003 row only) | one row removed |
| 11 Reapply | `npm run api:migrate 2>&1 \| tee rehearsal-logs/11-reapply.txt; $S \| tee rehearsal-logs/11-state.txt; diff rehearsal-logs/01-state.txt rehearsal-logs/11-state.txt` | exit 0; the diff is empty except the migration timestamps (none are printed) |
| 12 Repeat 3 and 4 | as above, logs `12-*.txt` | all pass |

**Step 3 hazard (found while preparing, not yet fixed):** the test "refuses to start when the connecting role cannot switch to afe_app" in `apps/api/src/rls.test.ts` only runs when the connecting role is not a superuser, which CI is, so it has never run for real. Roles are cluster-wide, so while it has `afe_app` revoked, any other test file running at the same time can fail. That is why step 3 uses `--fileParallelism=false`. If it still fails, report it as a test defect, not as an isolation failure. Step 3 also needs `CREATE DATABASE` rights for `postgres` on Supabase (believed available, unverified); if refused, that is a limitation to record, and the direct database checks of step 6 plus the state snapshots are the fallback.

## 6. Cleanup of the disposable environment

1. Copy `rehearsal-logs/` somewhere durable first (they contain no secrets; check with `grep -ri password rehearsal-logs` before sharing).
2. `psql "$DATABASE_URL" -c "select datname from pg_database where datname like 'artify_test_%'"`: drop any leftovers (`drop database <name> with (force)`).
3. Delete the scratch project in the Supabase dashboard (Project settings, General, Delete project). This removes the database and all roles with it.
4. If the project must be kept briefly, reset its database password first (Project settings, Database).
5. `unset DATABASE_URL AUTH_DEV_SECRET`; close the shell; delete `rehearsal-logs/` locally when no longer needed; remove any credential saved for a session environment.
6. Confirm `Ecosystem` was not touched (its tables list is still empty) and no Vercel variable changed.

## 7. Report format

PASS or FAIL per step with the log file name, every failure and limitation stated, and a merge recommendation. Merge and any hosted apply remain separate owner approvals.
