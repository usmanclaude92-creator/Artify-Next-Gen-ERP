# T-11 Monitoring, backups, recovery and data retention

Status: **audit and proposal, not applied.** The code added by T-11 (a readiness probe and a read-only restore check) changes no production setting. Nothing here has been run against a hosted database. Evidence levels: VERIFIED (seen in code or tool output), PROPOSED, DECISION NEEDED (owner), UNVERIFIED (must be checked in a dashboard or with the vendor; plans and prices change).

## 1. Audit: what exists today

| Area | Finding | Evidence |
|---|---|---|
| Web errors | A render error is caught by `ErrorBoundary` and shown as a recovery panel; the only report is `console.error`. The code has a comment "hook for error reporting once one is configured". No `window.onerror` or unhandled-rejection handler. Nothing leaves the browser. | VERIFIED `src/components/common/ErrorBoundary.tsx` |
| Web uptime | `erp.artifysols.com` on Vercel (static SPA, no server functions). No external uptime check. Vercel keeps deployment history, so a bad release can be rolled back from the dashboard. | VERIFIED `vercel.json`; UNVERIFIED Vercel plan features |
| API errors | Fastify logs JSON to stdout with the `authorization` header redacted. Every request has an `X-Request-Id` (client value if safe, else a UUID), echoed in responses and written to `audit_log.request_id`. Unhandled errors return a generic 500 problem document and log the error with that id. 4xx and 5xx `AppError`s were not logged before T-11. There is no host yet to collect the logs (D-02). | VERIFIED `apps/api/src/app.ts`, `session.ts` |
| Database health | `/healthz` runs `select 1` and returns 500 if the database is down. It is exempt from rate limits. T-11 adds `/readyz`: 200 with latency, or 503 with no detail after 2 s. | VERIFIED `routes/system.ts` |
| Pool and driver errors | The `pg` pool reports connection errors to the log and replaces broken connections. | VERIFIED `db/connect.ts` |
| Audit trail | `audit_log` is append-only by database triggers (update, delete, truncate rejected) and written in the same transaction as the change. | VERIFIED migration `0001` |
| Backups | None configured by this repository. The Supabase project `Ecosystem` is on the Free plan, which has no managed backups or point-in-time recovery (the decisions register says so; confirm in the dashboard). It is empty and not connected, so nothing is at risk today. | VERIFIED register D-02; read-only inspection of the project; UNVERIFIED plan limits |
| Restore | No procedure, no drill, no integrity check before T-11. | VERIFIED (absent) |
| Retention and deletion | No policy. The code can neither delete audit rows (by design) nor attachments (no DELETE grant is proposed under T-09). | VERIFIED |
| Alerts and incidents | None. No on-call owner, channel or incident log. | VERIFIED (absent) |
| Secrets in operations | The Supabase management token and database password are on the housekeeping list (D-11). | VERIFIED register |

## 2. Proposal (cheapest option first; reuse what exists)

### 2.1 Monitoring and alerts

| Layer | Proposal | Cost | Status |
|---|---|---|---|
| Web availability | A scheduled GitHub Actions workflow (every 5–10 minutes) fetching the site and checking for HTTP 200, the security headers (`npm run check:headers` already exists) and the app title; on failure it opens or comments on a GitHub issue labelled `incident`. No third-party service. | Free (Actions minutes; a private repository has a monthly allowance, DECISION NEEDED if exceeded) | PROPOSED, workflow not added |
| API availability | The same workflow calls `/readyz` once the API has a host (D-02). 503 or a latency above a threshold (proposed 1.5 s, three failures in a row) raises the incident. | Free | Endpoint IMPLEMENTED; workflow PROPOSED |
| Database health | Supabase dashboard reports and the project issue checks (security, performance, health: all clear today) plus `/readyz`. Alert on: disk use above 80 percent, connection saturation, long locks (decision on thresholds). | Included in plan | PROPOSED; UNVERIFIED which alerts the plan offers |
| API errors | Log every 5xx with request id (IMPLEMENTED for `AppError` 5xx; unhandled errors were already logged). Ship the container's stdout to the host's log search; alert on 5xx rate and on any `database_unavailable`. | Host dependent (D-02) | PROPOSED |
| Browser errors | Option A (free, no vendor): none, rely on user reports and the error boundary. Option B: a free-tier error tracker (needs a CSP `connect-src` origin, a privacy review and a no-PII filter). Option C: a first-party `/v1/client-errors` endpoint on the API. Recommendation: B or C only once real users exist; DECISION NEEDED. No browser code was added, because a report needs a destination first. | Free to low | DECISION NEEDED |
| Incident log | One GitHub issue per incident using `docs/operations/incident-log-template.md`; a short post-incident review within five working days. | Free | IMPLEMENTED (template) |
| Alert routing | Who is notified, how (email, mobile push, chat) and the response times. | None | DECISION NEEDED |

### 2.2 Backups and recovery

Requirements follow from two numbers the owner must set: **RPO** (how much data may be lost) and **RTO** (how long the system may be down). Nothing below invents them.

| Option | What it gives | Rough cost (UNVERIFIED, check Supabase pricing) | Meets |
|---|---|---|---|
| A. Free plan | No backups. A paused or damaged project is lost. | 0 | Demo only; **not acceptable for real data** |
| B. Pro plan, daily backups | Platform backups with a retention of days (for example seven), restore through the dashboard. RPO up to 24 hours. | Low monthly plan fee | RPO 24 h |
| C. Pro plan plus point-in-time recovery add-on | Restore to any second inside the retention window (WAL archiving). RPO near zero. The add-on needs a compute size above the smallest. | Plan fee plus a monthly add-on that is much higher than B | RPO minutes |
| D. B or C plus an independent logical dump | A scheduled `pg_dump`, encrypted, stored in a different provider or account, so a lost Supabase account or a plan lapse does not lose the data. | Storage only, small | Protects against provider and account failure |

Recommendation: **B for the first customer, C when the owner sets an RPO under a few hours, and always D for the finance and audit tables**, because ERP records are legal records. The final choice is DECISION NEEDED (plan, region, add-on, who pays).

Verification, in the order of cost:
1. **Every restore is checked** with `npm run verify-restore -w @artify/api` (IMPLEMENTED): read-only, run against the restored copy, exits non-zero on failure. It checks the connection, applied migrations against the journal, all 10 tables, the audit append-only triggers, validated constraints, orphaned references, audit log readability and reference data.
2. **A restore drill** into a separate, disposable project, following `docs/operations/disaster-recovery-runbook.md`: quarterly and after any major schema change (frequency is a DECISION). Record the time taken (actual RTO) and the data age (actual RPO) in the incident log.
3. **Backup presence check**: after enabling B or C, a monthly manual check that the newest backup is under 24 hours old (or the WAL window is current), and an alert when it is not.

### 2.3 Data retention and secure deletion

Nothing in the repository defines retention, so **no period is stated here**. The owner and counsel must decide the items in section 4. Design constraints that already exist and must be respected:

- `audit_log` is append-only by design. A legal erasure request therefore cannot delete audit rows; the usual answer is to keep audit rows free of personal data (store ids, not names) and to **pseudonymise** the user record instead. Whether that satisfies the applicable Omani data protection and commercial records rules is a legal question (DECISION NEEDED, not answered here).
- Backups keep deleted data until they expire, so the backup retention period must be no longer than the longest promise made about deletion, or deletion must say so.
- Secure deletion proposal: logical deletion (status flag and legal hold check) first; physical purge by a reviewed, audited, tenant-scoped job that runs as a dedicated role; attachments removed from object storage in the same job; a purge report written to the audit log. Not built.

### 2.4 Disaster recovery

See `docs/operations/disaster-recovery-runbook.md` (scenarios: bad release, data corruption or human error, loss of the database, loss of the Supabase account or region, compromised credentials). Web recovery is independent of the database: roll back the Vercel deployment.

## 3. What T-11 changed in the repository

| Change | Purpose |
|---|---|
| `GET /readyz` (`apps/api/src/routes/system.ts`) | Readiness for monitors: 200 with latency or 503 `database_unavailable` after 2 s; no connection detail leaks. Public, rate limited. |
| 5xx `AppError` logging (`app.ts`) | Log-based alerts can see `database_unavailable` and other service errors with the request id. |
| `apps/api/src/ops/verifyRestore.ts` and `npm run verify-restore` | Read-only restore integrity check. |
| `apps/api/src/ops.test.ts` | 8 tests: readiness up, down and slow; restore check passes and detects a missing migration, a disabled audit trigger and a missing table; table list cannot drift. |
| `auth.test.ts` allowlist | The public-route allowlist now names `/healthz` and `/readyz` explicitly. |
| `docs/operations/*` | This report, the runbook, the incident template. |

## 4. Missing business decisions (also in the decisions register, D-15 to D-24)

1. Recovery targets: RPO and RTO per environment.
2. Supabase plan, region, PITR add-on, and the independent dump destination, owner and encryption key custody.
3. Retention periods per record class (financial, tax, HR, audit, attachments, logs), and the legal source for each.
4. Personal data: erasure and pseudonymisation rules versus the append-only audit trail; data residency (the project is in Mumbai).
5. Backup retention and how it interacts with deletion promises.
6. Alert channel, on-call owner, response times, severity definitions.
7. Browser error reporting option (none, third party, or first-party endpoint) and its privacy review.
8. Restore authority: who may order a restore, who approves, and how a restore is communicated to users.
9. Drill frequency and who signs a drill off.
10. Log retention and where logs are kept (depends on D-02).

## 5. Outstanding risks

- **No backups exist for any hosted database.** Harmless while it holds only a demo or nothing; a blocker for any real data.
- **No external uptime monitoring today.** An outage of the demo site is found by users.
- **Free-plan projects pause after inactivity** (UNVERIFIED), which is an availability risk for any shared test environment.
- **The runbook is untested.** Until a drill is run in a disposable project, the stated times are estimates, not measurements.
- **Logs have no home** until the API is hosted (D-02); the first-incident evidence would be lost.
- **`/readyz` shows only that the database answers.** It does not prove that RLS (T-09, unmerged) or migrations are current; the startup check for that belongs to T-09.
- **The restore check proves structure, not business correctness.** Ledger totals must be reconciled by the finance owner after any real restore.
- **The restore check assumes the 10 current tables.** Adding a table needs `EXPECTED_TABLES` updated (a test fails if not).
- **Attachments** have metadata in the database but no storage backend yet; their backup and deletion are undefined.
- **Free GitHub Actions minutes** may not cover a 5-minute poll on a private repository (DECISION NEEDED).

## 6. Not in scope, reported separately

The second Vercel project `artify-next-gen-erp` and the public `VITE_VERCEL_*` build metadata (D-10) remain open; they widen the surface to monitor but were not touched.
