# T-11 owner approval checklist (decisions D-15 to D-24)

Status: **approved by the owner on 2026-12-14 (message "All approved", from mobile) for D-15, D-16, D-16a, D-17, D-19, D-24a, D-25 and the quick wins (uptime workflow, merges, default-privileges migration 0004, notebook deletion).** The owner also said yes to the Pro upgrade and the restore drill; neither has been executed (they need the owner in the Supabase dashboard; no project was created, nothing purchased). Still **open** (no value given): D-02, D-03, D-18, D-20, D-21 deputy name, D-23 budget confirmation, D-24 and record-retention periods. Original text follows.

Original status: **proposed, not approved.** The values below are the owner's *initial proposals* (message of the T-11 follow-up); each one needs an explicit "approved" from the owner before it is recorded as a decision. Nothing is purchased, activated or executed. Evidence levels: OWNER (stated by the owner), PROPOSED (mine), UNVERIFIED (check with the vendor), NOT DECIDED.

How to answer: reply with the decision ids and "approved", "approved with change: ...", or "defer".

| Id | Decision | Owner's proposal | Check against the design | Approve / change / defer |
|---|---|---|---|---|
| D-15 | Recovery targets | **RPO 24 h, RTO 8 h** (OWNER) | Consistent with daily backups (a failure just before the next backup loses up to 24 h of data). A restore into a new project of a small database is expected to take well under 8 h (UNVERIFIED until the drill measures it). Tighter RPO needs PITR (D-16). Applies to production; staging may be looser (NOT DECIDED). | |
| D-16 | Backup tier | **Daily backups; PITR deferred pending cost review** (OWNER). Pro-plan proposal: `supabase-pro-backup-proposal.md` | Free plan has no managed backups, so this needs the paid plan before any real data. An independent encrypted dump is **not** in the owner's list and stays NOT DECIDED (it protects against account or provider loss, which platform backups do not). | |
| D-16a | Backup protection | **Encrypted, restricted access** (OWNER) | Platform backups are encrypted at rest by the provider and reachable only by project owners and admins (UNVERIFIED, confirm). Our own dumps (if approved) must be encrypted with a key held by the owner, never in the repository. Who holds access is NOT DECIDED (proposal: two named people at most). | |
| D-17 | Retention | **Backup retention 7 days** (OWNER) | This is the *backup* window only. It is not a retention period for financial, tax, HR or audit records, which stay NOT DECIDED and need the legal source (counsel). 7 days matches the standard Pro daily-backup window (UNVERIFIED). | |
| D-18 | Personal data vs append-only audit log; data residency | NOT DECIDED | No policy invented. The design keeps personal data out of audit rows (ids only) and relies on pseudonymising the user record; needs legal review. The project region is Mumbai; whether that meets residency obligations is NOT DECIDED. | |
| D-19 | Alert routing | **Email-based alerts initially** (OWNER) | Who receives them, severity names and acknowledgement times are NOT DECIDED. Proposal: the uptime workflow opens a GitHub issue labelled `incident`, and GitHub emails everyone watching the repository; Supabase project emails go to the owners. | |
| D-20 | Browser error reporting | NOT DECIDED | Recommendation unchanged: decide when real users exist. | |
| D-21 | Restore authority | NOT DECIDED (the safeguards say a production restore always needs the owner's explicit approval) | Proposal: owner approves each production restore in writing; deputy named. | |
| D-22 | Drill frequency and sign-off | NOT DECIDED | Proposal: one drill before the first real data, then quarterly. The first drill needs its own approval (see below). | |
| D-23 | Uptime polling budget | NOT DECIDED | Proposal: 10-minute poll in GitHub Actions; confirm the repository's included minutes first (UNVERIFIED). | |
| D-24 | Log home and retention | NOT DECIDED (depends on D-02) | Operational logging rules proposed below. | |
| D-24a | Privacy-safe operational logging | **Required** (OWNER); the exact rules need approval | Proposed rules, already true in code unless marked: the `authorization` header is redacted (done); log request id, route, status, actor id and company id; **never** log request or response bodies, tokens, passwords, connection strings, email addresses or names (rule; credentials, cookies and API keys are redacted and bodies are not logged, enforced by a test in `ops.test.ts`); the audit log stores ids, not personal data. Log retention period NOT DECIDED. | |

## Separate approvals still required (not granted by approving the table above)

| Action | Why separate | Status |
|---|---|---|
| Upgrade Supabase to Pro and enable daily backups for the production project | Spends money; changes production settings | Not requested yet; proposal ready |
| Enable PITR | Extra recurring cost and compute requirement | Deferred by the owner |
| Create a disposable project and run the restore drill | Creates infrastructure; touches a hosted database | Not requested yet; procedure ready |
| Scheduled uptime workflow | Calls the production site every 10 minutes; uses Actions minutes | Written in PR #8 (`.github/workflows/uptime.yml`); **inert until PR #8 is merged to `main`**; polling budget D-23 still open |
| Any production restore | Can lose recent data | Always needs written approval |

## Outstanding questions that block sign-off
1. Retention periods for records and logs, and their legal sources (D-17, D-18, D-24).
2. Residency requirement versus the Mumbai region (D-18).
3. Whether an independent encrypted dump is wanted in addition to platform backups (D-16).
4. Alert recipients and severity wording (D-19).
5. Restore authority and deputy (D-21).
