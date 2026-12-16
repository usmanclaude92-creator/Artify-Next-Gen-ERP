# 04. Development phases and task tracking

Three numbering systems exist in the repository. They are not interchangeable and none is owner-approved as the roadmap.

| System | Where | What it is | Level |
| --- | --- | --- | --- |
| **In-app phase labels** "Phase 2" to "Phase 18" | `phase` field on every navigation node (`src/navigation/data`) | Module 01 = Phase 2 … module 17 = Phase 18. "Phase 1" is not a module; the audit read it as the architecture and shell. | VERIFIED (labels exist); INFERRED (that they are an 18-phase roadmap) |
| **Plan phases A to F** | `docs/DEVELOPMENT_PLAN.md` | A front-end hardening, B platform foundation, C module waves 1 to 10, D AI, E integrations and Oman compliance, F production readiness | PROPOSED |
| **Tasks T-01 to T-33** | `docs/audit/full-system/13-remaining-development-roadmap.md` | Findings-driven correction and build tasks from the audit; T-01 to T-06 were re-confirmed in the Phase 0 report | PROPOSED, executed task by task on owner approval |

The original **approved 18-phase roadmap with acceptance criteria was not found** ([10](10-source-register-and-gaps.md)). Per
audit report 02, no phase can be classed "Completed" without acceptance criteria; the audit's provisional status is
0 completed, 17 partially completed, 1 in progress (phase 2, the only module with backend work).

## In-app phase labels versus modules

| Label | Module | Label | Module |
| --- | --- | --- | --- |
| Phase 2 | 01 System Management | Phase 11 | 10 Projects & Job Costing |
| Phase 3 | 02 BI & Reporting | Phase 12 | 11 Budgeting |
| Phase 4 | 03 Administration | Phase 13 | 12 SCM |
| Phase 5 | 04 Banking & Treasury | Phase 14 | 13 Asset Management |
| Phase 6 | 05 Procurement | Phase 15 | 14 QMS |
| Phase 7 | 06 Sales & CRM | Phase 16 | 15 Construction / Contract |
| Phase 8 | 07 Inventory | Phase 17 | 16 Financial Accounting |
| Phase 9 | 08 Manufacturing | Phase 18 | 17 Compliance, Risk & Audit |
| Phase 10 | 09 HR | | |

(The consistency test checks this table against the code.)

## Plan phase status (as recorded in `docs/DEVELOPMENT_PLAN.md`)

| Phase | Status | Level |
| --- | --- | --- |
| A front-end hardening (A1 to A12) | A1 to A11 done; A4 (data seam) and A5 (form kit) only partly rolled out (Finance pilot) | VERIFIED in plan and tests |
| B platform foundation (B1 to B10) | B1, B2, B3 (API side), B4 (policy), B5, B7, B8 (partial), B9 (started) done; B6 workflow engine, B10 observability and backups not started; no web sign-in | VERIFIED |
| C module waves 1 to 10 | Wave 1 (Finance core) and Wave 2 T-17a (server slice) and T-17b (web) built on the API and merged, T-17c (requisitions) merged, T-17d (returns, credit and debit notes) merged, T-17e (service lines, inspection, PO close) merged; Wave 2 merged (T-17a to T-17g, PRs #19 to #25); Wave 3 merged (T-18a to T-18h, PRs #26 to #33); Wave 4 T-19a (bank accounts, signatories, supplier payments) merged (PR #34), T-19b (bank statements, matching, reconciliation) built on a branch; not deployed to a hosted database. Waves 5 to 10 not started | VERIFIED |
| D AI, E integrations, F go-live | Not started | VERIFIED |

## Task register T-01 to T-33

Status is as of `main` at `a6ac69b` (2026-12-16). "Branch" means work exists on a branch that the owner has not yet approved for merge.

| Task | Title (audit roadmap) | Status | Evidence |
| --- | --- | --- | --- |
| T-01 | Deployment and package-manager consistency | **Merged** (`a5e68f0`) | `vercel.json` Bun install; Bun pinned in CI |
| T-02 | Finance journal validation and reversal | **Merged** (`9696c97`); front-end store only, no server ledger | `src/test/financeValidation.test.tsx` |
| T-03 | HR Employee Lifecycle crash | **Merged** (earlier, before Phase 0 baseline) | Phase 0 report section 9 |
| T-04 | Security headers | **Merged** (`dbca261`) | `vercel.json`, `docs/security/security-headers.md` |
| T-05 | Dependency security and AI labels | **Merged** (`c9b138b`, PR #2) | `bun audit`: 0 advisories; AI surfaces labelled; `src/test/aiLabels.test.tsx` |
| T-06 | Governance documentation | **Merged** (PR #3); owner-supplied documents still missing | this folder |
| T-07 | Users sign in; API decides permissions | **Merged** (PR #4), **dormant**: demo mode stays the default; enabling needs D-02, D-03, D-13, CSP origins and a second-factor enrolment path | [authentication.md](../security/authentication.md); `src/test/auth.test.tsx`, `apps/api/src/auth.test.ts` |
| T-08 | Company and branch context in every module and call | **Merged** (PR #5): company context done for the shell, runners, selector and the Finance repository; branch scoping and other modules' repositories not done | [authentication.md](../security/authentication.md) (Company context) |
| T-09 | Cross-tenant isolation enforced by the database | **Merged** (PR #7; migrations 0003 and 0004 still **not applied** to any hosted database): RLS migration 0003 proposed and tested, **not applied** to any hosted database (needs approval; D-02); branch isolation not designed | [tenant-isolation-rls.md](../security/tenant-isolation-rls.md) |
| T-10 | Rate limiting, trusted proxy | **Merged** (PR #6) (in-memory per-IP and per-user limits, `TRUST_PROXY` defaults to nobody); fleet-wide counting not done | [api-rate-limiting.md](../security/api-rate-limiting.md) |
| T-11 | Error reporting, traces, backups and restore drill | **Merged** (PR #8) (audit, readiness probe, restore integrity check, runbook, incident template); no backups configured, no drill run, owner decisions D-15 to D-24 open | [monitoring-backup-recovery.md](../operations/monitoring-backup-recovery.md) |
| T-12 | Router, form-kit and query decisions recorded | **Merged** (PR #9): ADR 0002; D-25 approved by the owner 2026-12-14; no dependency or code changed | [adr/0002-frontend-router-forms-query.md](../adr/0002-frontend-router-forms-query.md) |
| T-13 | Module 01 on the API | **T-13a merged** (PR #10, companies). **T-13c merged** (PR #11; audit trail screen reads `/v1/audit-log` in http mode; no IP or user agent stored or invented). T-13b, d, e, f wait for owner decisions | [adr/0003-module-01-on-the-api-plan.md](../adr/0003-module-01-on-the-api-plan.md) |
| T-14 | Server-side approval workflow | **Merged** (PR #12; currency rule T-14b, PR #15): one-level approval API with RLS built and tested; the journal creator can no longer approve their own journal when a colleague submits it (fixed 2026-12-15); chains, delegation, currency of limits and document reactions need owner decisions; migrations 0005 and 0006 not applied | [approval-workflow.md](../security/approval-workflow.md) |
| T-15 | Each L3/L4 URL selects its own screen | **Audit and ratchet merged** (PR #13). **Pilot merged** (PR #14): Finance transaction URLs select their tab (15 of 46 have their own screen, was 0); other modules and unmapped transactions wait for the owner's mapping review | [adr/0004-t15-url-screens-plan.md](../adr/0004-t15-url-screens-plan.md) |
| T-16 | Wave 1 Finance on the database | **Merged** (T-16a and T-16c PR #17, T-16b and T-16d to h PR #18; owner approved 2026-12-15). T-16a: ledger tables, database guards, RLS, journal create/post/reverse and trial balance API for HOLD-01 in base currency, General Ledger screen on the API in http mode; migrations 0007-0009 not applied to any hosted database. **T-16c:** financial statements and account ledger on the server, parity with the web to the baisa. **T-16b, T-16d to T-16h built** with the recommended defaults the owner delegated (D-31 to D-39): period close/reopen/lock and year-end, exchange rates and foreign-currency lines, VAT tax codes, chart maintenance and dimensions, approval before posting, recurring journals, FX revaluation and intercompany tagging; migrations 0010-0011 not applied to any hosted database. Defaults D-27 to D-39 open to owner change; intercompany matching/elimination and statutory reserve not built | [adr/0005-t16-finance-on-the-database-plan.md](../adr/0005-t16-finance-on-the-database-plan.md) |
| T-17 | Wave 2 Procure-to-Pay | **T-17a merged** (PR #19; server slice: suppliers, PO with approval, goods receipts, three-way match with override, AP open items, posting events; defaults D-40 to D-55). **T-17b merged** (PR #21; web: procurement repository with mock and http, PO, receipt and invoice screens and the Finance AP sub-ledger panel on the API in http mode; other procurement screens read-only demo data; no `localStorage` in http mode, D-54; mock mode and the public demo unchanged). **T-17c merged** (PR #22; purchase requisitions with one approval and whole conversion into a draft PO, server and web 05.02; defaults D-56 to D-59; migrations 0014-0015). **T-17d merged** (PR #23; purchase returns against posted receipts, supplier credit notes and our debit notes against posted invoices with negative AP items, server and web 05.08; defaults D-60 to D-67; migrations 0016-0017). **T-17e merged** (PR #24; (service lines confirmed by receipt with three-way matching kept, receipt inspection before posting, cancelling draft receipts, closing issued orders once GR/IR is cleared with short-close, closed orders final; partial and multiple receipts and invoices covered by tests; server and web 05.05-05.06; defaults D-68 to D-75; migrations 0018-0019). **T-17f and T-17g merged** (PR #25; T-17f: foreign-currency orders, receipts and invoices at their own dates' rates, FX difference on the invoice to the FX gain/loss account, one AP control account per currency revalued by the system journal, per-currency reconciliation, returns and notes refused on foreign orders, defaults D-76 to D-84, migrations 0020-0021; T-17g: AP aging by supplier and currency and a read-only payment proposal for Treasury, `GET /v1/payables/aging` and `/payment-proposal`, Finance 16.02 in http mode, defaults D-85 to D-88, no migration). All T-17 slices merged. Migrations 0012-0021 not applied to any hosted database | [adr/0006-t17-procure-to-pay-plan.md](../adr/0006-t17-procure-to-pay-plan.md) |
| T-18 to T-25 | Waves 3 to 10 | **T-18a to T-18h merged** (PRs #26 to #33). **T-19 assessed** in [ADR 0008](../adr/0008-t19-banking-treasury-plan.md); plan T-19a approved 2026-12-16 and **merged** (PR #34) (bank accounts on one BANK GL account each, signatories with limits, supplier payments entered, approved within limit and released by a signatory, three different people, posted once Dr AP Cr bank with PAY numbers, partial payments and credit notes netted, reversal reopens the items, manual journals to bank accounts refused; D-129 to D-138; migrations 0036-0037, not applied to any hosted database). T-18 (Wave 3 Order-to-Cash) assessed in [ADR 0007](../adr/0007-t18-order-to-cash-plan.md); plan T-18a approved 2026-12-15. **T-18a built** on branch `claude/eager-cerf-k8qrkr` (server slice in HOLD-01, OMR: customers with credit limit and manual hold, sales orders with the server's credit check and hold release by approval, delivery notes with quantities only, customer invoices from deliveries or for services posted once to AR 1020 with output VAT from tax codes and gap-free numbers allocated at posting, AR open items with due dates, AR reconciliation, AR control locked against manual journals; defaults D-89 to D-99; migrations 0022-0023, not applied to any hosted database). The owner authorised T-18b to T-18h on 2026-12-15 (one PR each, merged together at the end). **T-18b built** (web: Sales 06.02, 06.06, 06.07 and Finance 16.03 on the API in http mode, D-100). **T-18c built** (customer receipts posted Dr bank Cr AR by someone other than the creator, allocation oldest first or by hand, unallocated cash kept as a customer credit, AR aging, D-101 to D-105; migrations 0024-0025). **T-18d built** (credit notes against posted invoices by quantity at the invoice prices, posted by another person, applied to the invoice first with the rest kept as a customer credit, returned goods off the order counters, D-106 to D-110; migrations 0026-0027). **T-18e built** (quotations priced like orders, valid up to 90 days, one approval on the gross by someone other than the creator, converted whole into a draft order before expiry; D-111 to D-115; migrations 0028-0029). **T-18f built** (dunning runs with letters at three levels by days overdue, kept as issued; new orders on credit hold past 60 days overdue; customer statements; D-116 to D-119; migrations 0030-0031). **T-18g built** (CRM on the server: leads qualified and converted into one opportunity or disqualified, opportunities with a weighted pipeline, won only for a customer of the master, activities; nothing deleted, contact details kept out of the audit log; D-120 to D-123; migrations 0032-0033). **T-18h built** (sales to customers kept in a foreign currency: priced in their currency, credit and approvals in OMR, invoiced at the invoice-date rate into an AR account per currency, FX revaluation and per-currency reconciliation; receipts, credit notes, dunning and statements stay with OMR customers; D-124 to D-128; migrations 0034-0035). **T-19b built** on a branch (bank statements imported as MT940 or CSV and checked against the previous closing balance, matching by rules R1 and R2 or by hand at exact sums, reconciliation as at the statement date prepared by one person and signed off by another, final once signed, matched journals not reversed; D-139 to D-147; migrations 0038-0039, not applied to any hosted database). T-19c to T-25 not started | [03](03-module-dependencies-and-sequence.md) |
| T-26 | Event and posting layer for all modules | Not started | |
| T-27 | VAT, AP, AR, bank and FX logic proven by tests | Not started | |
| T-28 | Server-side AI service | Not started (blocked by D-07) | [08](08-ai-strategy.md) |
| T-29 | Behavioural, integration, permission, performance and security tests; visual baselines | Not started | |
| T-30 | Large-file split, heading fixes | Not started | |
| T-31 | Staging and production environments, secrets, CI/CD gate | Not started (blocked by D-02) | |
| T-32 | Authorised penetration test | Not started | |
| T-33 | Final acceptance sign-off | Not started | [05](05-acceptance-criteria.md) |

The register is a summary; the full table with priority, effort and finding ids is in the audit roadmap. When a task
changes status, update this table in the same change.
