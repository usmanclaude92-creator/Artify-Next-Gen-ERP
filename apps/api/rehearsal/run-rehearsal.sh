#!/usr/bin/env bash
# T-09 rehearsal on the Ecosystem Supabase project, from the owner's computer (plan T-09/T-14).
# Usage:   read -rs DATABASE_URL && export DATABASE_URL     # Ecosystem SESSION pooler (port 5432) string, ?sslmode=require
#          bash apps/api/rehearsal/run-rehearsal.sh                 # steps 0-7: apply, seed, tests, start-up checks
#          bash apps/api/rehearsal/run-rehearsal.sh --rollback      # steps 8-12 as well (asks you to type ROLLBACK)
# Optional: DATABASE_URL_TXPOOLER=<same project, port 6543> to repeat the start-up check on the transaction pooler.
# Never prints the connection string. Logs go to rehearsal-logs/ (no secrets). Refuses any database that is not Ecosystem.
set -uo pipefail
REF="nomrdfmeacrbeukrhsul"
ROLLBACK=0; [ "${1:-}" = "--rollback" ] && ROLLBACK=1
LOG=rehearsal-logs; mkdir -p "$LOG"
PASS=0; FAIL=0; RESULTS="$LOG/result.txt"; : > "$RESULTS"
say() { printf '%s\n' "$*" | tee -a "$RESULTS"; }
ok()   { PASS=$((PASS+1)); say "PASS  $1"; }
bad()  { FAIL=$((FAIL+1)); say "FAIL  $1"; }
check() { # check "name" "pattern" file
  if grep -Eq "$2" "$3"; then ok "$1"; else bad "$1 (expected: $2, see $3)"; fi; }

[ -n "${DATABASE_URL:-}" ] || { echo "Set DATABASE_URL first (read -rs DATABASE_URL && export DATABASE_URL)"; exit 2; }
case "$DATABASE_URL" in *"$REF"*) ;; *) echo "Refusing: DATABASE_URL does not contain the Ecosystem project ref. Nothing was run."; exit 2;; esac
command -v psql >/dev/null || { echo "psql is required"; exit 2; }
export AUTH_DEV_SECRET="${AUTH_DEV_SECRET:-rehearsal-only-secret-with-32-chars-minimum!}"
S() { psql "$DATABASE_URL" -X -A -t -f apps/api/rehearsal/state.sql; }
Q() { psql "$DATABASE_URL" -X -A -t -c "$1"; }

start_api() { # start_api <url> <logfile> <expect: up|fail>
  local url="$1" out="$2" expect="$3" pid i
  DATABASE_URL="$url" AUTO_MIGRATE=false PORT=3100 setsid nohup npm run start -w @artify/api > "$out" 2>&1 & pid=$!
  for i in $(seq 1 40); do
    sleep 1
    if curl -fsS "http://localhost:3100/readyz" > "$out.readyz" 2>/dev/null; then kill -TERM -- "-$pid" 2>/dev/null; wait "$pid" 2>/dev/null; [ "$expect" = up ] && return 0 || return 1; fi
    kill -0 "$pid" 2>/dev/null || { [ "$expect" = fail ] && return 0 || return 1; }
  done
  kill -TERM -- "-$pid" 2>/dev/null; return 1
}

say "== Ecosystem rehearsal $(date -u +%FT%TZ) (rollback: $ROLLBACK) =="
Q "select current_database() || ' ' || current_user" | tee -a "$RESULTS" >/dev/null

say "-- step 0 baseline"; S | tee "$LOG/00-baseline.txt" > /dev/null
check "baseline: no afe_app yet (a fresh Ecosystem)" "role afe_app: missing" "$LOG/00-baseline.txt"

say "-- step 1 apply migrations 0000-0006 (same role as the API)"
npm run api:migrate > "$LOG/01-migrate.txt" 2>&1 && ok "migrate exit 0" || bad "migrate failed (see $LOG/01-migrate.txt)"
S | tee "$LOG/01-state.txt" > /dev/null
check "afe_app exists, no login/super/bypass" "role afe_app: exists login=f super=f bypassrls=f" "$LOG/01-state.txt"
check "11 tables with RLS and none without" "tables without RLS: \(none\)" "$LOG/01-state.txt"
check "17 policies" "policies: 17" "$LOG/01-state.txt"
check "6 afe_ functions" "afe_ functions: 6" "$LOG/01-state.txt"
check "afe_app has 15 table privileges" "afe_app table privileges: 15" "$LOG/01-state.txt"
check "anon/authenticated have none" "anon/authenticated table privileges in public: 0" "$LOG/01-state.txt"
check "7 migrations" "migrations applied: 7" "$LOG/01-state.txt"
Q "select 'default ACL for anon/authenticated left in public: ' || count(*) from pg_default_acl d join pg_namespace n on n.oid=d.defaclnamespace where n.nspname='public' and pg_get_userbyid(d.defaclrole)=current_user and d.defaclacl::text ~ '(anon|authenticated)='" > "$LOG/01-defacl.txt"
check "0004: no default grants to anon/authenticated for our objects" "left in public: 0" "$LOG/01-defacl.txt"

say "-- step 2 demo seed (fictional data)"
npm run api:seed > "$LOG/02-seed.txt" 2>&1 && ok "seed exit 0" || bad "seed failed (see $LOG/02-seed.txt)"

say "-- step 3 isolation and API tests on this cluster, serially"
TEST_DATABASE_URL="$DATABASE_URL" npx vitest run --root apps/api --fileParallelism=false > "$LOG/03-tests.txt" 2>&1 && ok "vitest (serial) passed" || bad "vitest failed (see $LOG/03-tests.txt)"
Q "select 'leftover test databases: ' || count(*) from pg_database where datname like 'artify_test_%'" > "$LOG/03-leftovers.txt"
check "no leftover artify_test_ databases" "leftover test databases: 0" "$LOG/03-leftovers.txt"

say "-- step 4 start-up check, healthy"
if start_api "$DATABASE_URL" "$LOG/04-start-ok.txt" up; then ok "API starts and /readyz answers"; else bad "API did not start (see $LOG/04-start-ok.txt)"; fi

say "-- step 5 revoked role must stop the API (always re-granted afterwards)"
trap 'Q "grant afe_app to current_user" >/dev/null 2>&1' EXIT
Q "revoke afe_app from current_user" > /dev/null
if start_api "$DATABASE_URL" "$LOG/05-start-revoked.txt" fail; then check "start-up refused with SET ROLE message" "SET ROLE failed" "$LOG/05-start-revoked.txt"; else bad "API ran although afe_app was revoked"; fi
Q "grant afe_app to current_user" > /dev/null
if start_api "$DATABASE_URL" "$LOG/05-start-regranted.txt" up; then ok "API starts again after the grant"; else bad "API did not start after re-grant"; fi

say "-- step 6 missing and invalid context, as afe_app"
psql "$DATABASE_URL" -X -A -t > "$LOG/06-context.txt" 2>&1 <<'SQL'
begin; set local role afe_app;
select 'no context companies=' || count(*) from companies;
select 'no context approvals=' || count(*) from approval_requests;
select set_config('app.tenant_id', 'not-a-uuid', true);
select count(*) from companies;
rollback;
SQL
check "no context returns no companies" "no context companies=0" "$LOG/06-context.txt"
check "no context returns no approval requests" "no context approvals=0" "$LOG/06-context.txt"
check "invalid context errors out (fails closed)" "invalid input syntax for type uuid" "$LOG/06-context.txt"

say "-- step 7 transaction pooler (optional)"
if [ -n "${DATABASE_URL_TXPOOLER:-}" ]; then
  if start_api "$DATABASE_URL_TXPOOLER" "$LOG/07-start-6543.txt" up; then ok "API starts on the transaction pooler"; else bad "API did not start on the transaction pooler (see $LOG/07-start-6543.txt)"; fi
else say "SKIP  DATABASE_URL_TXPOOLER not set"; fi

if [ "$ROLLBACK" = 1 ]; then
  say "-- steps 8-12 rollback and reapply (destructive to the rehearsal schema only)"
  printf 'Type ROLLBACK to roll back migrations 0003-0006 on the Ecosystem project: '; read -r answer
  [ "$answer" = "ROLLBACK" ] || { say "Rollback not confirmed; stopping."; exit 1; }
  Q "select 'approval requests: ' || count(*) from approval_requests" > "$LOG/08-rows.txt"
  check "approval_requests is empty (safe to drop)" "approval requests: 0" "$LOG/08-rows.txt"
  [ "$FAIL" -eq 0 ] || { say "Earlier failures: not rolling back."; exit 1; }
  Q "select 'rows before: ' || (select count(*) from tenants) || ',' || (select count(*) from companies) || ',' || (select count(*) from audit_log)" > "$LOG/08-before.txt"
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -f apps/api/rollback/0006_approval_requests_rls.down.sql > "$LOG/08-down-0006.txt" 2>&1 && ok "0006 down" || bad "0006 down failed"
  Q "drop table approval_requests; drop type approval_status;" > "$LOG/08-down-0005.txt" 2>&1 && ok "0005 down (table is empty)" || bad "0005 down failed"
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -f apps/api/rollback/0003_rls_tenant_isolation.down.sql > "$LOG/08-down-0003.txt" 2>&1 && ok "0003 down" || bad "0003 down failed"
  S | tee "$LOG/08-state.txt" > /dev/null
  check "rollback: 0 policies" "policies: 0" "$LOG/08-state.txt"
  check "rollback: 0 afe_ functions" "afe_ functions: 0" "$LOG/08-state.txt"
  check "rollback: no table has RLS" "tables with RLS: \(none\)" "$LOG/08-state.txt"
  check "rollback: afe_app role kept, no table privileges" "afe_app table privileges: 0" "$LOG/08-state.txt"
  Q "select 'rows after: ' || (select count(*) from tenants) || ',' || (select count(*) from companies) || ',' || (select count(*) from audit_log)" > "$LOG/08-after.txt"
  [ "$(sed 's/before/X/' "$LOG/08-before.txt" | sed 's/^rows X: //')" = "$(sed 's/^rows after: //' "$LOG/08-after.txt")" ] && ok "row counts unchanged by rollback" || bad "row counts changed by rollback"
  if start_api "$DATABASE_URL" "$LOG/09-start-rolledback.txt" fail; then check "API refuses to start without RLS" "not enabled|not set up" "$LOG/09-start-rolledback.txt"; else bad "API ran without RLS"; fi
  Q "delete from drizzle.__drizzle_migrations where id >= (select min(id) from (select id from drizzle.__drizzle_migrations order by id desc limit 4) t)" > "$LOG/10-journal.txt" 2>&1 && ok "journal rows for 0003-0006 removed" || bad "journal cleanup failed"
  npm run api:migrate > "$LOG/11-reapply.txt" 2>&1 && ok "reapply exit 0" || bad "reapply failed (see $LOG/11-reapply.txt)"
  S | tee "$LOG/11-state.txt" > /dev/null
  if diff -q "$LOG/01-state.txt" "$LOG/11-state.txt" >/dev/null; then ok "state after reapply identical to step 1"; else bad "state after reapply differs from step 1 (diff $LOG/01-state.txt $LOG/11-state.txt)"; fi
  if start_api "$DATABASE_URL" "$LOG/12-start-ok.txt" up; then ok "API starts after reapply"; else bad "API did not start after reapply"; fi
fi

say "== PASS $PASS  FAIL $FAIL =="
grep -ri 'postgres://\|password' "$LOG" >/dev/null 2>&1 && say "WARNING: logs may contain a secret; check before sharing" || say "Logs checked: no connection string or password found"
[ "$FAIL" -eq 0 ]
