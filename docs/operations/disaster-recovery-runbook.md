# Backup restoration and disaster recovery runbook (T-11, DRAFT)

Status: **draft, never executed.** Times are placeholders until a drill measures them. Do not run any step against production without the owner's explicit approval (see section 1). Plan-specific steps (Supabase dashboard names) are UNVERIFIED: confirm them in the dashboard before the first drill.

## 1. Rules for every recovery

1. **One incident commander** (the owner or their delegate) decides; everything is written to the incident log (`incident-log-template.md`) as it happens, with times.
2. **Restore into a new, separate project first.** Verify it. Only then decide whether to switch traffic or restore in place.
3. **Never restore over production without written owner approval** naming the backup or the recovery time.
4. **Preserve evidence:** before changing anything, record the newest `audit_log` id, the migration count, the time, and keep the damaged database until the review is finished.
5. **Credentials:** use a restore-only connection string held in a shell variable; never paste it into chat, a ticket or the repository. After the incident rotate any credential that was shared.
6. Tell users what happened and what data window was lost (decision 8 in the T-11 report: who communicates).

## 2. Scenarios

### S1. Bad release (web)
Vercel dashboard, Deployments, choose the last good deployment, Promote or Instant Rollback. No data is involved. Record the deployment ids. Time: minutes.

### S2. Bad release (API) or bad migration
1. Stop the API (or roll the host back to the previous image).
2. If a migration is the cause, use its reviewed down script (for T-09: `apps/api/rollback/0003_rls_tenant_isolation.down.sql`, with the owner's approval) or restore (S3).
3. Run `npm run verify-restore -w @artify/api` against the database.

### S3. Data corruption or human error (database reachable)
1. Freeze writes: stop the API.
2. Pick the target: the last good time (PITR) or the last good daily backup.
3. **Restore into a new project** (Supabase dashboard, Backups, restore; or from the independent dump, section 3).
4. Point a local shell at the restored copy and run `npm run verify-restore -w @artify/api`. Every line must read PASS.
5. Compare: newest `audit_log` id and counts of companies, users and fiscal periods against the incident notes; ask the finance owner to reconcile the last known trial balance when ledger tables exist.
6. Decide, with the owner: switch the API to the restored project (change `DATABASE_URL` on the host, restart, run `/readyz`) or copy the missing rows back by a reviewed script. Keep the old database until the review is done.
7. Rotate database credentials.

### S4. Database loss (project deleted, paused beyond recovery, region down)
1. Create a new project (same region unless the region is the failure; a change of region is a data residency decision).
2. Restore from the newest independent dump (section 3) or the platform backup if the account still exists.
3. Apply any migrations newer than the dump (`npm run api:migrate`, then `verify-restore`).
4. Re-create the `afe_app` role grant if T-09 is merged (the migration does it).
5. Update `DATABASE_URL`, restart the API, check `/readyz`, check sign-in end to end (once authentication is enabled).

### S5. Supabase account or provider failure
Only the independent dump survives. Restore it into a different PostgreSQL 17 host (self-hosted or another managed provider) and run `verify-restore`. The Supabase Auth users are not in the dump: users must be re-invited or recreated. This is why the identity decision (D-03) matters for recovery time.

### S6. Credential compromise
1. Rotate the database password and any API keys; revoke sessions; rotate `AUTH_DEV_SECRET`-class secrets (never present in production).
2. Review `audit_log` for the window (request ids, actors) and the Supabase logs.
3. If data may have been altered, treat as S3 with a restore point before the first suspicious event.

## 3. Independent logical dump (proposed, not scheduled)

```bash
# Run from a trusted machine or a locked-down job; the string is read from a secret store, not typed into a ticket.
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges --file afe-$(date -u +%Y%m%dT%H%M%SZ).dump
# Encrypt before it leaves the machine (key kept by the owner, not in the repository):
age -r "$AGE_RECIPIENT" -o afe-....dump.age afe-....dump        # or gpg --symmetric
sha256sum afe-....dump.age > afe-....dump.age.sha256
```

Restore into the **new** database (never the live one without approval):

```bash
createdb afe_restore   # or the new project's database
pg_restore --no-owner --no-privileges --dbname "$RESTORE_URL" afe-....dump
DATABASE_URL="$RESTORE_URL" npm run verify-restore -w @artify/api
```

Notes: a custom-format dump keeps constraints and triggers (the audit triggers are verified afterwards). Platform roles (`afe_app`) and grants are not in a `--no-privileges` dump: re-apply the migrations or the T-09 grant statements. The dump contains personal and financial data: encrypt it, restrict who can read it, and apply the backup retention decision to it.

## 4. Restore drill (do this before real data, then on the agreed schedule)

| Step | Check |
|---|---|
| 1 | Create a disposable project (Free plan is enough for a logical-dump drill; platform backup and PITR drills need the paid plan). |
| 2 | Load known data (demo seed), note the newest `audit_log` id and row counts. |
| 3 | Take a dump (section 3) or a platform backup. Note the start time. |
| 4 | Damage the source (in the disposable project only): delete rows or drop a table. |
| 5 | Restore into a second disposable project. Note the end time. |
| 6 | `verify-restore` passes; counts and the newest audit id match step 2. |
| 7 | Record actual RTO (end minus start) and RPO (data age) in the incident log as a drill entry; list gaps found. |
| 8 | Delete both projects; unset credentials. |

## 5. Who and when (all DECISION NEEDED)
Incident commander and deputy; who may approve a production restore; maximum time to acknowledge an alert; drill frequency; backup custodian; legal contact for data loss notifications.
