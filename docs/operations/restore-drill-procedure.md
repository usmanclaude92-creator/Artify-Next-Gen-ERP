# Disposable Supabase restore drill (T-11)

Status: **procedure only. No project was created and no drill was run.** The drill needs the owner's separate explicit approval, and the disposable project is created by the owner (or after approval, with a connection string supplied the safe way, see the T-09 rehearsal guide). It uses **test data only**: the fictional demo seed. Never use production data or credentials.

## 0. Preconditions (all must be true)
- Owner approval for the drill is recorded in the incident log (type "drill").
- Two **new** Free projects, named `afe-drill-source` and `afe-drill-restore`, in the same organisation as nothing else of value; no link to Vercel, no custom domain, no real users.
- Nothing from production or Ecosystem is copied in. Passwords are generated for this drill and used only in a shell variable.
- The repository is on the T-11 branch (or `main` after merge) with `bun install --frozen-lockfile` done.

## 1. Procedure (logical dump drill, works on the Free plan)

| Step | Command or action | Expected |
|---|---|---|
| 1 | `export SRC_URL=...` (source, session pooler, port 5432) | host is `afe-drill-source` |
| 2 | `DATABASE_URL="$SRC_URL" npm run api:migrate; DATABASE_URL="$SRC_URL" npm run api:seed` | demo tenant loaded |
| 3 | Record: `psql "$SRC_URL" -At -c "select count(*), max(id) from audit_log"` and counts of `companies`, `users`, `fiscal_periods`. Note the time **T0**. | numbers noted |
| 4 | `pg_dump "$SRC_URL" --format=custom --no-owner --no-privileges -f drill.dump`; encrypt it (`age`/`gpg`) and decrypt it again before step 6 to prove the key works | file and checksum |
| 5 | Damage the source (source project only): `delete from companies where ...` or `drop table attachments` | damage visible |
| 6 | `export DST_URL=...` (restore project), then `pg_restore --no-owner --no-privileges --dbname "$DST_URL" drill.dump`. Note the end time **T1**. | restore completes |
| 7 | `DATABASE_URL="$DST_URL" npm run verify-restore -w @artify/api` | every line PASS, `RESULT: PASS` |
| 8 | Repeat the counts from step 3 on `$DST_URL` | identical to step 3 |
| 9 | `DATABASE_URL="$DST_URL" AUTH_DEV_SECRET=... npm run api:dev`, then `curl localhost:3001/readyz` | 200 ready |
| 10 | Negative test: run `verify-restore` against `$SRC_URL` (damaged) | FAIL naming the damage |
| 11 | Write the drill record (below) | |
| 12 | Cleanup (section 3) | |

Optional second drill, **paid** and separately approved: a platform-backup restore on a Pro project (dashboard restore into a new project), repeating steps 7 to 9 and measuring time. PITR is not covered (deferred).

## 2. Drill record (copy into the incident issue)

| Item | Value |
|---|---|
| Date, people | |
| Source and restore project ids (not connection strings) | |
| T0, T1, **measured RTO** (T1 minus T0 plus verification time) vs target 8 h | |
| **Measured RPO** (age of the newest data restored) vs target 24 h | |
| `verify-restore` result before damage, after restore, on the damaged source | |
| Counts before and after | |
| Problems and gaps found; runbook corrections | |
| Sign-off (owner) | |

## 3. Cleanup
1. Delete `drill.dump`, its decrypted copy and checksum; remove the encryption key used only for the drill.
2. Delete both Supabase projects (Project settings, General, Delete project).
3. `unset SRC_URL DST_URL AUTH_DEV_SECRET`; close the shell.
4. Keep only the drill record (no secrets) in the incident issue.

## 4. Limitations
The logical-dump drill proves the dump-and-restore path and the integrity check, not the platform's own backup service, and not PITR. It also proves nothing about attachments (not built) or Auth users (Supabase Auth data is not in this database).
