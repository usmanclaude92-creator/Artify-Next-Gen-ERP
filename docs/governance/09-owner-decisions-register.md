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

Process: when the owner decides, change the status here, link the ADR or document that records it, and update the documents that cite the id.
| D-25 | **Front-end router, forms and server-state libraries (T-12):** keep the hand-rolled router, kit plus shared zod and react-hook-form on first need, TanStack Query at T-13 behind the repositories; confirm the 200 KB initial bundle budget. | Plan section 4.1 proposed all three libraries; none is installed and the budget has about 43 KB of headroom | T-13, T-15, T-16 | Proposed in docs/adr/0002-frontend-router-forms-query.md; **not approved** |
