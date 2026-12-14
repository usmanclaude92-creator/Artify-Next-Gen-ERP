# 09. Owner decisions register

Items only the owner can decide. Other documents refer to them by id. Status: all **OPEN** unless stated.
Sources: this review, `docs/DEVELOPMENT_PLAN.md` section 16 and Phase 0 report section 12.

| Id | Decision | Why it matters | Blocks | Recommendation on record (PROPOSED) |
| --- | --- | --- | --- | --- |
| D-01 | **Supply or approve the governing documents:** original module hierarchy (`Comprehensive_ERP_Module_Hierarchy`), the roadmap with its phases, acceptance criteria, vision and scope statement, role/SoD/approval requirements. Or declare the shipped hierarchy and the plan as approved. Also decide what counts as "complete" for a hierarchy item. | Without them no phase can be called complete and nothing here can be VERIFIED as a requirement | T-06 completion, T-33, any phase sign-off | Owner supplies; documents are then placed in this folder and the hierarchy compared with [02](02-module-hierarchy.md) |
| D-02 | **API hosting and database region/plan:** a second Vercel project rooted at `apps/api`, or a container host (the latter conflicts with the Vercel + Supabase instruction); Supabase plan (Free has no backups); staging environment. Record the outcome as ADR 0002. | ADR 0001 and plan §4.1 are stale against the owner constraint | T-09, T-10, T-11, T-31 | Phase 0 E2/E4 |
| D-03 | **Identity provider:** Supabase Auth (fits the constraint) or another OIDC provider; MFA policy; sign-up policy; custom access-token hook for the tenant claim. | Gates sign-in and everything after it; the API's MFA check does not match Supabase tokens today | T-07 and later | Supabase Auth with invite-only sign-up and MFA |
| D-04 | **MVP scope and pilot customer:** is the MVP Waves 1 to 4 (Finance, P2P, O2C, Treasury)? who is the pilot? | Fixes what must be real first | Wave planning | Waves 1 to 4 with one pilot customer |
| D-05 | **Team, budget and timeline.** | The plan's estimates assume a team of about 8 | Planning only | Adjust timeline to the team |
| D-06 | **Data residency and data protection:** Supabase has no Middle East region (project is in Mumbai); confirm acceptable for Omani data, PDPL position, retention. Region cannot be changed later. | Must precede real data | Any real-data use | Phase 0 E10 |
| D-07 | **AI strategy:** whether to build real AI, provider and model, budget, first use cases, data-sharing rules, review policy. | Until decided, all AI stays a labelled simulation | T-28 | Server-side gateway, read-only first ([08](08-ai-strategy.md)) |
| D-08 | **Arabic and RTL timing:** full module translation before first customer, or later. | Only the shell is translated | Pilot readiness | Before first go-live |
| D-09 | **Branding:** AFE vector logo; whether buttons stay brand indigo or follow module accents. | Current logos are raster and still read "NEXT GEN ERP SYSTEM" | None | Owner supplies logo |
| D-10 | **Second Vercel project** `artify-next-gen-erp` (team `usmanvivo92-bot`) deploys this repository publicly: keep, disconnect or merge into `afe`? | Extra public production surface; receives every merge; not inspectable here | None, but a security hygiene item | Confirm intent |
| D-11 | **Secrets housekeeping:** revoke the Supabase management token used to create the project; reset the database password before first use; where connection strings live (Vercel sensitive environment variables). | Credentials hygiene | First database use | Phase 0 E11 |
| D-12 | **Demo site:** keep erp.artifysols.com as a public demo on seeded data, separate from customer environments. | Determines whether the demo and production can share infrastructure | T-31 | Keep separate |
| D-13 | **Supabase hardening** before real data: close or invite-only sign-up, password policy, captcha, SSL enforcement, network restrictions, site URL. | Defaults are open | Real data | Phase 0 E3 |
| D-14 | **Housekeeping approvals:** delete the tracked `undefined/` folder (36 PNG files, about 16 MB) and stale branches; retire `metadata.json` AI Studio leftovers. | Repository hygiene; not done (out of scope of T-06) | None | Approve cleanup task |
| D-15 | **Recovery targets (T-11):** RPO and RTO for production and for staging. | Every backup choice follows from them | T-11 sign-off, any real data | None proposed; owner sets them |
| D-16 | **Supabase plan, region and backup tier (T-11):** daily backups only, or point-in-time recovery; independent encrypted dump destination, its owner and key custody. | Free plan has no backups; cost differs several times between options | Real data | Paid plan with daily backups plus an independent dump; PITR when the RPO needs it |
| D-17 | **Retention periods per record class (T-11):** financial, tax, HR, audit, attachments, logs, backups, with the legal source for each. | No policy exists; nothing was invented | Purge jobs, backup expiry | Counsel and owner decide |
| D-18 | **Personal data and the append-only audit trail (T-11):** erasure versus pseudonymisation; data residency (project is in Mumbai). | Audit rows cannot be deleted by design | Real personal data | Keep personal data out of audit rows; legal review |
| D-19 | **Alert routing and severity (T-11):** channel, on-call owner, acknowledgement times, severity definitions. | Alerts without an owner are not alerts | First production user | Owner decides |
| D-20 | **Browser error reporting (T-11):** none, a free-tier third party (CSP origin and privacy review), or a first-party endpoint. | Needs a destination and a no-PII rule | Real users | Decide when real users exist |
| D-21 | **Restore authority (T-11):** who may order and approve a production restore, and who tells users. | A restore can lose recent data | Runbook sign-off | Owner approves each production restore |
| D-22 | **Drill frequency and sign-off (T-11).** | Untested backups are not backups | Production readiness | Quarterly and after major schema changes |
| D-23 | **Uptime polling budget (T-11):** GitHub Actions minutes for a 5-minute poll, or an external free monitor. | Private repository minutes are limited | Monitoring workflow | Owner decides |
| D-24 | **Log home and retention (T-11):** depends on the API host (D-02). | No host, no logs | First API deployment | After D-02 |

Process: when the owner decides, change the status here, link the ADR or document that records it, and update the documents that cite the id.
