# Artify Financial Ecosystem: Complete Audit Report

**Independent audit of the 18-phase / 17-module development: architecture, integration, financial integrity, AI, security, testing and production deployment.**

Audit date: 2026-12-14 · Audited commit: `8debb6d` · Audit-only: no code, data or configuration was changed during the audit.

This document is the 15 audit reports assembled in order, unchanged, so it can be read or shared as one file. The individual reports are in this folder (`01-…` to `15-…`), with scripts and raw results in `evidence/`.

## Status update after the audit (2026-12-14)

The audit reports describe the system as audited (commit `8debb6d`). Two findings have since been fixed in commit `26086a7` (the audit itself did not change code; the fixes were made afterwards at the owner's request):

| Finding | Status now | Verification |
| --- | --- | --- |
| F-001 Production deployments failing (`workspace:*` rejected by `npm install`) | **Resolved** | Vercel deployment of `26086a7` is READY and aliased to https://erp.artifysols.com; reproduced the failure and the fix on a clean copy; `bun install --frozen-lockfile` also passes |
| F-007 HR Employee Lifecycle crash (two tabs, three L4 routes) | **Resolved** | Regression tests fail without the fix and pass with it; local tab sweep 124 areas / 430 tabs / 0 crashes; production check: all three HR routes and both tabs open with no error panel |
| F-009 Production installs unlocked with npm while CI uses bun | **Still open** | Production still runs `npm install` without a lockfile; `CLAUDE.md` now states this |

Open findings after these fixes: **P0 3 · P1 8 · P2 13 · P3 5 = 29** (originally 31). The headline conclusions are unchanged: 0 of 18 phases and 0 of 17 modules complete, 0 of 795 items verified end to end, no integration, Finance accepts invalid postings, no sign-in or permissions, no real AI, not production-ready. Report 14's checklist is otherwise as audited; item "Production builds the latest `main`" now passes, which makes it 11 of 67 passing instead of 10.

## Contents

1. [01 — Executive Summary](#01--executive-summary)
2. [02 — 18-Phase Development Status](#02--18-phase-development-status)
3. [03 — 17-Module Development Status](#03--17-module-development-status)
4. [04 — ERP Hierarchy Coverage](#04--erp-hierarchy-coverage)
5. [05 — Main Architecture Audit](#05--main-architecture-audit)
6. [06 — Module Integration Audit](#06--module-integration-audit)
7. [07 — Financial Integrity Audit](#07--financial-integrity-audit)
8. [08 — AI Architecture Audit](#08--ai-architecture-audit)
9. [09 — Security and Enterprise Readiness Audit](#09--security-and-enterprise-readiness-audit)
10. [10 — Testing and Quality Audit](#10--testing-and-quality-audit)
11. [11 — Production Deployment Audit](#11--production-deployment-audit)
12. [12 — Complete Gap Register](#12--complete-gap-register)
13. [13 — Remaining Development Roadmap](#13--remaining-development-roadmap)
14. [14 — Final Acceptance Checklist](#14--final-acceptance-checklist)
15. [15 — Evidence and Verification Log](#15--evidence-and-verification-log)


---

# 01 — Executive Summary

**Artify Financial Ecosystem (AFE): independent audit of the 18-phase / 17-module development.**
Audit date: 2026-12-14 · Commit audited: `8debb6d` (`main`) · Production: https://erp.artifysols.com (serving `a80940c`).

> **Bottom line.** AFE is a polished, well-structured front-end prototype that demonstrates the whole 17-module ERP hierarchy with fictional data. It is **not** a working ERP: it has no sign-in, no server-side data for 16 of 17 modules, no integration between modules, and its financial module accepts invalid entries. A real back-end foundation has started (Phase B) but is not connected to the web app or deployed. **The two most recent production deployments are failing**, so production is frozen on an older build. Nothing here is production-ready.

Method, evidence and limits: report 15. Findings: report 12 (31 findings: **P0 3 · P1 10 · P2 13 · P3 5**). Plan to close them: report 13.

## A. Overall development progress (18 phases)

| Measure | Result |
| --- | --- |
| Total planned phases | 18 (Phase 1 shell + Phases 2–18 = the 17 modules; inferred, no approved roadmap exists: report 02) |
| Fully completed | **0** |
| Partially completed | **17** |
| In progress | **1** (Phase 2, System Management: the only module with back-end work) |
| Not started / Blocked / Not verified | 0 / 0 / 0 |
| Weighted completion, **production scope** | **34.2%** (item-weighted over the 17 module phases; 34.4% mean over 18 phases) |
| Weighted completion, **prototype scope** | **62.3%** (62.9% mean over 18 phases) |

The two percentages are separate lenses (not combined) and rest on assumed weights, because no approved acceptance criteria exist (report 02 §5, report 15 §4). They estimate effort completed, not readiness.

## B. ERP module progress (17 modules)

| Fully completed | Partially completed | In progress | Not started |
| ---: | ---: | ---: | ---: |
| **0** | **16** | **1** | **0** |

Module completion: **34.2%** production scope, **62.3%** prototype scope. Best: System Management 42.1% / 71.2%, Business Intelligence 36.1% / 67.2%, Finance 34.9% / 64.7%. Weakest: HR 30.3% / 56.5% (crashing tabs), Procurement 30.4% / 55.7%. Per-module matrix: report 03.

## C. Functional coverage (795 hierarchy items: 17 / 124 / 129 / 525)

| Measure | Count | Share |
| --- | ---: | ---: |
| Items expected (shipped hierarchy; the approved hierarchy file was not found) | 795 | — |
| **Implemented and verified end to end** (server, persistence, authorisation, audit) | **0** | 0% |
| UI present, business behaviour unverified | 789 | 99.2% |
| Weakly evidenced | 3 | 0.4% |
| Crashes | 3 (HR 09.07.01.03–.05) | 0.4% |
| Missing routes | 0 | 0% |
| Items whose own screen differs from the parent screen | 14 of 129 L3; 109 of 525 L4 | 11% / 21% |

All 795 routes load and round-trip; 12 modules have **no** L4 route with its own screen (each opens its area screen). "Present" is a user-interface statement only (report 04).

## D. Architecture alignment

- **Approved master architecture:** none found, so alignment is assessed against the repository's own plan and ADR 0001.
- **Implemented correctly:** React/Vite/Tailwind shell; lazy module registry; URL routing (795/795); repository seam; Fastify + zod + Drizzle + PostgreSQL 16 API; OIDC verification; append-only audit with in-transaction writes; gapless numbering; approval/SoD policy library; performance budget (146.9 KB gzip startup vs 200); CI including PostgreSQL 16.
- **Deviated:** hand-rolled router instead of a library; custom form kit instead of react-hook-form + zod; no TanStack Query; web app not moved to `apps/web`; production installs with npm without a lockfile although docs say bun.
- **Major risks:** (1) no integration or event layer, modules hold duplicate master data; (2) business rules live in browser stores and must be rebuilt server-side; (3) broken deployment pipeline; (4) over-broad implicit admin role; (5) 12 modules rely on parent screens for L4 items.
- Verdict: foundations are sound; the architecture is **not yet realised** beyond the shell and a thin API slice (report 05).

## E. Production readiness

| Dimension | Assessment | Key evidence |
| --- | --- | --- |
| Development completeness | **Low**: 0 verified items; ~34% (production scope) | Reports 02–04 |
| Module integration | **None**: 0 of 15 required flows; 0 cross-module imports | Report 06 |
| Financial integrity | **Fails**: unbalanced voucher posts; closed-period posting accepted; no reversal; caller-supplied base amount applied | Report 07, probes P1–P6 |
| Security | **Not enterprise-ready**: no sign-in/permissions in the web app; no security headers; 15 dependency advisories (2 critical, dev); implicit admin role; no rate limiting | Report 09 |
| AI functionality | **None**: 7 UI-only simulations; "Gemini" labels are misleading; SDK unused | Report 08 |
| Testing and QA | **Strong on structure, weak on behaviour**: 95 + 54 tests and 11 e2e pass; known defects pass CI; 12 visual tests skipped | Report 10 |
| Production deployment | **Failing**: newest two deployments ERROR; production on `a80940c`; no API, DB, monitoring, backup | Report 11 |
| **Overall production readiness** | **Not production-ready** | Report 14: 10 of 67 acceptance items pass |

## F. Remaining work (priority order; report 13 has all 33 tasks)

1. **T-01 (P1, small): repair the Vercel build** (`workspace:*` rejected by `npm install`; align install with the lockfile).
2. **T-02 (P0): Finance validation** (balanced entries, period lock, reversal, derived base amounts) and **T-03: HR crash**.
3. **T-07/T-08 (P0/P1): sign-in, authorisation and company context** across the app and API; fix the implicit admin role (T-09).
4. **T-04, T-05, T-10: security headers, dependency upgrades and honest AI labels, rate limiting.**
5. **T-13, T-14: System Management and approvals on the server**, then the **module waves T-16 → T-25** (Finance, procure-to-pay, order-to-cash, Banking, Inventory/SCM, Projects/Construction, Budgeting/Assets, HR/payroll, Manufacturing/Quality, Compliance/BI/Admin), each sized L to XL, on a shared posting layer (T-26).
6. **T-28 real AI service; T-29 behavioural tests; T-31 environments, monitoring, backups; T-32 penetration test; T-33 sign-off.**

Owner decisions that block progress: hosting region, OIDC provider, approved hierarchy/roadmap/acceptance documents, final logo assets.

## G. Final verdict

| # | Question | Answer (evidence) |
| ---: | --- | --- |
| 1 | How much has genuinely been developed? | About **34% of a production ERP** and **62% of what it declares itself to be** (a front-end prototype with mocked data). **0 of 795** functions are verified end to end. Real, working engineering: shell, routing, 795 screens, shared kit, accessibility, performance budget, CI, and a small API/database/audit foundation. |
| 2 | How much remains? | About **66% of the production scope**: server-side data and rules for 16 modules, authentication and permissions, integration, real AI, operations. Ten module waves plus platform work (T-07…T-33), each L–XL in size. |
| 3 | How many of 18 phases are complete? | **0.** 17 partially complete, 1 in progress. |
| 4 | How many of 17 modules are fully functional? | **0.** None runs on a server, none is integrated, none has verified business rules. |
| 5 | Aligned with the original master architecture? | **Cannot be confirmed**: no approved master architecture or hierarchy file exists in the repository. Against the repository's own plan: shell and API stack aligned; four stack choices deviate; the integrated, multi-tenant, server-driven architecture is not built. |
| 6 | Modules integrated into one unified ecosystem? | **No.** 0 cross-module imports; all 15 required flows absent; duplicate master data; company context reaches only the dashboard and two System Management views. |
| 7 | Technically ready for production? | **No.** Failing deployment pipeline, no authentication, no server data, invalid financial postings accepted, no security headers, no monitoring or backups. |
| 8 | What must be completed before release? | Report 14, items D–I: working deployment (T-01); Finance controls (T-02); sign-in and permissions (T-07–T-09); server persistence, audit and approvals for every module (T-13–T-25); integration (T-26); security fixes and a penetration test (T-04, T-05, T-10, T-32); real, governed AI if it is to be claimed (T-28); behavioural tests (T-29); operations (T-11, T-31); owner sign-off (T-33). |

## What is working and should be kept

The application shell, URL routing, module registry, shared components, accessibility and performance work, the API conventions and the tested domain policy library are good foundations; the audit recommends extending them, not rewriting (report 05 §7).

## A note on this audit's own finding F-001

The failed deployments come from the Phase B commit `8ae74ef` (workspace dependency syntax that npm rejects). The audit rules forbade changing code, so it is reported, not fixed; the correction is small and listed as T-01.


---

# 02 — 18-Phase Development Status

Audit date: 2026-12-14 · Source evidence: runtime crawl of all 795 hierarchy routes, test runs, code scans (see report 15).

## 1. Which 18 phases?

**Limitation (important).** No approved 18-phase roadmap, phase specification, acceptance criteria, or completion reports exist in the repository, in any branch, or in git history (searched file names, file contents and deleted files; see report 15). `Comprehensive_ERP_Module_Hierarchy-1.md` is also absent.

The only in-repository statement of the phase structure is the application's own metadata: every navigation node carries a `phase` label (`src/navigation/data/modules_*.ts`): **Phase 2 System Management … Phase 18 Compliance, Risk & Audit** (phase number = module code + 1), and the top bar shows "Phase 1 Architecture Active". This gives **18 phases = Phase 1 (architecture and application shell) + 17 module phases**. This mapping is an *inference from metadata*, not an approved plan. The phase scope below is therefore each module's hierarchy (the 795-item register in report 04) and, for Phase 1, the architecture requirements listed in the audit brief.

Because acceptance criteria were not available, **no phase can be classified "Completed"**: that status requires verified acceptance criteria. Statuses are assigned by the audit's own evidence rules and are provisional until the approved roadmap is supplied.

## 2. Status register

| Phase | Name | Planned scope (from hierarchy) | Production-scope completion | Prototype-scope completion | Status |
| --- | --- | --- | ---: | ---: | --- |
| 1 | Architecture and application shell | 19-point architecture checklist (below) | 48.9% | 86.0% | Partially Completed |
| 2 | System Management | 96 items (L1–L4) | 42.1% | 71.2% | In Progress |
| 3 | Business Intelligence & Reporting | 44 items (L1–L4) | 36.1% | 67.2% | Partially Completed |
| 4 | Administration & General Business Management | 49 items (L1–L4) | 34.5% | 63.1% | Partially Completed |
| 5 | Banking & Treasury Management | 44 items (L1–L4) | 33.0% | 60.9% | Partially Completed |
| 6 | Procurement & Purchasing | 49 items (L1–L4) | 30.4% | 55.7% | Partially Completed |
| 7 | Sales & CRM | 49 items (L1–L4) | 33.6% | 62.2% | Partially Completed |
| 8 | Inventory & Warehouse Management | 43 items (L1–L4) | 32.3% | 59.5% | Partially Completed |
| 9 | Manufacturing / Production | 37 items (L1–L4) | 31.8% | 58.6% | Partially Completed |
| 10 | Human Resources (HR) | 44 items (L1–L4) | 30.3% | 56.5% | Partially Completed |
| 11 | Project Management & Job Costing | 38 items (L1–L4) | 32.6% | 60.3% | Partially Completed |
| 12 | Budgeting & Financial Planning | 30 items (L1–L4) | 33.8% | 62.7% | Partially Completed |
| 13 | Supply Chain Management (SCM) | 34 items (L1–L4) | 33.1% | 61.2% | Partially Completed |
| 14 | Asset Management | 38 items (L1–L4) | 32.9% | 60.8% | Partially Completed |
| 15 | Quality Management (QMS) | 35 items (L1–L4) | 32.7% | 60.4% | Partially Completed |
| 16 | Construction / Contract Management | 49 items (L1–L4) | 33.3% | 61.6% | Partially Completed |
| 17 | Financial Accounting & Reporting | 67 items (L1–L4) | 34.9% | 64.7% | Partially Completed |
| 18 | Compliance, Risk & Audit | 49 items (L1–L4) | 32.7% | 60.3% | Partially Completed |

**Two completion lenses, deliberately not combined:**

- *Production-scope*: what is needed for a production ERP (UI 25, business logic 20, backend 20, database 15, integration 10, testing 10 points).
- *Prototype-scope*: what the repository itself declares it is today, a front-end prototype with mocked data (UI 50, business logic 30, testing 20 points).

The weights are my assumption (no approved acceptance criteria exist); the per-dimension scores are in report 03 and the method in section 5.

## 3. Totals

| Measure | Result |
| --- | --- |
| Phases planned | 18 |
| Completed | **0** |
| Partially Completed | **17** (Phase 1 and Phases 3–18) |
| In Progress | **1** (Phase 2 System Management: the only module with backend work) |
| Not Started | 0 |
| Blocked | 0 (the production deploy pipeline is currently failing, see report 11, but no phase work is blocked by it) |
| Not Verified | 0 (statuses rest on direct evidence; the *acceptance criteria* are unverified, see section 1) |
| Weighted completion, production scope (17 module phases, weighted by hierarchy items) | **34.2%** |
| Mean completion across all 18 phases, production scope | **34.4%** |
| Weighted completion, prototype scope (17 module phases) | **62.3%** |
| Mean completion across all 18 phases, prototype scope | **62.9%** |

## 4. Per-phase detail

### Phase 1 — Architecture and application shell (48.9% production scope)

| Deliverable | Credit | Evidence |
| --- | ---: | --- |
| Application shell, routing, deep links | 100% | `App.tsx` + `routeUrl.ts`; 795/795 routes resolve and round-trip |
| Module registry and lazy loading | 100% | `moduleRegistry.ts`; 17 lazy runners; size budget passes |
| Error boundaries | 100% | `ErrorBoundary`; crash panel verified on HR defect |
| Theming (light/dark) and brand assets | 90% | Light/dark verified by e2e and axe; brand raster logos still read "NEXT GEN ERP SYSTEM" |
| Internationalisation groundwork (EN/AR shell only) | 50% | Shell and 17 module names only; module screens forced LTR |
| Accessibility baseline (axe: 0 critical/serious on main pages) | 90% | axe: 0 critical/serious on main pages (both themes); heading levels repaired at runtime |
| Performance budget and code splitting | 100% | Startup JS 146.9 KB gzip vs 200 KB budget |
| CI pipeline (typecheck, tests, build, size, e2e) | 100% | GitHub Actions green on HEAD |
| Production deployment pipeline (Vercel build currently failing since 8ae74ef) | 40% | Vercel builds ERROR since commit 8ae74ef (report 11) |
| Test infrastructure (unit, e2e, axe) | 90% | 95 unit + 11 e2e + 54 API/domain tests pass |
| Data-access repository seam (Finance only) | 20% | Only Finance has a repository seam; default is mock |
| Authentication and sessions in the product (API only; web has none) | 15% | API verifies OIDC tokens; the web app has no sign-in |
| Central permissions enforced across modules | 10% | Role switcher is a simulation; `requiredPermissions` never enforced |
| Company/branch context propagated to modules | 10% | Company selector feeds the dashboard only |
| Central master data and shared services | 0% | No shared master data; each store owns its own copies |
| Central notifications and event handling | 0% | No event bus or shared notification service |
| Shared workflow engine used by modules | 0% | Per-module engines (Administration, Banking) only; none shared |
| Backend platform (API foundation slice) | 15% | API foundation: 2 resources, 10 tables |
| Observability, backup and disaster recovery | 0% | No monitoring, backup or restore |

### Phase 2 — System Management (42.1% production · 71.2% prototype)

- **Status:** In Progress
- **Scope:** 96 hierarchy items. **Verified completed:** all 96 items render without error in the runtime crawl; UI credit 90.4%.
- **Not implemented:** backend 10%, database 10%, integration 0% credit; business logic 60% (client-side in-memory only); testing 40%.
- **Remaining work:** Wire the web app to the companies/audit API (sign-in, typed client); API for users, roles, workflow, periods, numbering, notifications, integrations, security policies; server-side enforcement; replace the 70 L4 mock screens with API-backed ones; fix nothing else blocking (no crashes found).
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 3 — Business Intelligence & Reporting (36.1% production · 67.2% prototype)

- **Status:** Partially Completed
- **Scope:** 44 hierarchy items. **Verified completed:** all 44 items render without error in the runtime crawl; UI credit 94.3%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 4 — Administration & General Business Management (34.5% production · 63.1% prototype)

- **Status:** Partially Completed
- **Scope:** 49 hierarchy items. **Verified completed:** all 49 items render without error in the runtime crawl; UI credit 78.2%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 60% (client-side in-memory only); testing 30%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 5 — Banking & Treasury Management (33.0% production · 60.9% prototype)

- **Status:** Partially Completed
- **Scope:** 44 hierarchy items. **Verified completed:** all 44 items render without error in the runtime crawl; UI credit 81.8%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 6 — Procurement & Purchasing (30.4% production · 55.7% prototype)

- **Status:** Partially Completed
- **Scope:** 49 hierarchy items. **Verified completed:** all 49 items render without error in the runtime crawl; UI credit 71.4%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 7 — Sales & CRM (33.6% production · 62.2% prototype)

- **Status:** Partially Completed
- **Scope:** 49 hierarchy items. **Verified completed:** all 49 items render without error in the runtime crawl; UI credit 84.5%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 8 — Inventory & Warehouse Management (32.3% production · 59.5% prototype)

- **Status:** Partially Completed
- **Scope:** 43 hierarchy items. **Verified completed:** all 43 items render without error in the runtime crawl; UI credit 79.1%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 9 — Manufacturing / Production (31.8% production · 58.6% prototype)

- **Status:** Partially Completed
- **Scope:** 37 hierarchy items. **Verified completed:** all 37 items render without error in the runtime crawl; UI credit 77.3%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 10 — Human Resources (HR) (30.3% production · 56.5% prototype)

- **Status:** Partially Completed
- **Scope:** 44 hierarchy items. **Verified completed:** all 41 items render without error in the runtime crawl; UI credit 79.1%. 3 items crash.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 40% (client-side in-memory only); testing 25%.
- **Remaining work:** Fix the crash on Employee Lifecycle > Disciplinary Registry and Separation & EOSB tabs (3 L4 routes); server-side persistence, payroll/WPS posting, API, database, integration with Finance and Projects, behavioural tests.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 11 — Project Management & Job Costing (32.6% production · 60.3% prototype)

- **Status:** Partially Completed
- **Scope:** 38 hierarchy items. **Verified completed:** all 38 items render without error in the runtime crawl; UI credit 80.5%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 12 — Budgeting & Financial Planning (33.8% production · 62.7% prototype)

- **Status:** Partially Completed
- **Scope:** 30 hierarchy items. **Verified completed:** all 30 items render without error in the runtime crawl; UI credit 85.3%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 13 — Supply Chain Management (SCM) (33.1% production · 61.2% prototype)

- **Status:** Partially Completed
- **Scope:** 34 hierarchy items. **Verified completed:** all 34 items render without error in the runtime crawl; UI credit 82.4%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 14 — Asset Management (32.9% production · 60.8% prototype)

- **Status:** Partially Completed
- **Scope:** 38 hierarchy items. **Verified completed:** all 38 items render without error in the runtime crawl; UI credit 81.6%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 15 — Quality Management (QMS) (32.7% production · 60.4% prototype)

- **Status:** Partially Completed
- **Scope:** 35 hierarchy items. **Verified completed:** all 35 items render without error in the runtime crawl; UI credit 78.9%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 30%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 16 — Construction / Contract Management (33.3% production · 61.6% prototype)

- **Status:** Partially Completed
- **Scope:** 49 hierarchy items. **Verified completed:** all 49 items render without error in the runtime crawl; UI credit 83.3%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 17 — Financial Accounting & Reporting (34.9% production · 64.7% prototype)

- **Status:** Partially Completed
- **Scope:** 67 hierarchy items. **Verified completed:** all 67 items render without error in the runtime crawl; UI credit 81.5%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 45%.
- **Remaining work:** Enforce balanced vouchers, period locks, base-amount recomputation, reversals and control-account roll-ups; move the ledger to a transactional database; AP/AR/bank/VAT logic tests; posting integrations from Procurement, Sales, Assets, Payroll, Projects.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

### Phase 18 — Compliance, Risk & Audit (32.7% production · 60.3% prototype)

- **Status:** Partially Completed
- **Scope:** 49 hierarchy items. **Verified completed:** all 49 items render without error in the runtime crawl; UI credit 80.6%.
- **Not implemented:** backend 0%, database 0%, integration 0% credit; business logic 50% (client-side in-memory only); testing 25%.
- **Remaining work:** Server-side persistence, API and database; authorisation and audit trail on the server; integration with Finance and related modules; behavioural tests of module rules; per-transaction screens for the L4 items that today open the parent area screen.
- **Dependencies:** Phase 1 shared services (authentication, central permissions, company context, event/notification layer); the backend platform (Phase B of the development plan).

## 5. Calculation method

1. **UI credit** per hierarchy item: L1 = 1 if it renders; L2 = 1 if it shows a table, form or chart (or >1,500 characters of content), else 0.6; L3 = its area's credit; L4 = 0 if it crashes, 1 if it renders a screen distinct from its parent (word-shingle similarity <0.5), otherwise 0.8 / 0.6 / 0.3 if its name appears exactly / mostly / partly in the module's UI source. Module UI score = mean over its items.
2. **Business logic:** 50% for an in-memory client-side store with create/update/status actions (all 17); +10 points where behavioural tests exist (Finance, Administration, System Management); −10 points for verified integrity defects (HR crash; Finance integrity defects offset by its tests).
3. **Backend / database:** 0 except System Management 10% each (companies and audit log on the API; not used by the web app).
4. **Integration:** 0 for every module (zero cross-module dependencies, report 06).
5. **Testing:** 25% baseline (route smoke + e2e navigation), raised where behavioural tests exist (report 10).
6. Weighted module averages use hierarchy-item counts as weights; Phase 1 uses its own 19-point checklist and is excluded from the item-weighted average.

## 6. The development plan's own phases (A–F)

These are the phases in `docs/DEVELOPMENT_PLAN.md` (a different numbering from the 18 above): **Phase A** front-end hardening: A1–A12 done (routing, registry, error boundaries, repository seam for Finance only, shared kit, Arabic/RTL shell, accessibility, performance, e2e, CI); **Phase B** platform foundation: started (B1–B5, B7 and parts of B8/B9 done; B6, B10 and the web integration open); **Phases C–F** (module rollout waves, AI, integrations, go-live): not started. Note that A4 and A5 are marked done in the plan but are narrower than their original wording (repository seam: Finance only; shared kit: custom components, not react-hook-form + zod).


---

# 03 — 17-Module Development Status

Audit date: 2026-12-14. Method and limitations: see report 02 section 5 and report 15.

## 1. Module status matrix

Scores are 0–100 per dimension (what fraction of a production-grade requirement is verifiably present). "Frontend" is the UI score from the 795-route runtime crawl; "Backend" and "Database" are server-side only.

| # | Module | Frontend | Backend | Database | Business logic | Integrations | Testing | Overall status | Production-scope % | Prototype-scope % |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| 01 | System Management | 90.4% | 10% | 10% | 60% | 0% | 40% | In Progress | 42.1% | 71.2% |
| 02 | Business Intelligence & Reporting | 94.3% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 36.1% | 67.2% |
| 03 | Administration & General Business Management | 78.2% | 0% | 0% | 60% | 0% | 30% | Partially Completed | 34.5% | 63.1% |
| 04 | Banking & Treasury Management | 81.8% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 33.0% | 60.9% |
| 05 | Procurement & Purchasing | 71.4% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 30.4% | 55.7% |
| 06 | Sales & CRM | 84.5% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 33.6% | 62.2% |
| 07 | Inventory & Warehouse Management | 79.1% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 32.3% | 59.5% |
| 08 | Manufacturing / Production | 77.3% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 31.8% | 58.6% |
| 09 | Human Resources (HR) | 79.1% | 0% | 0% | 40% | 0% | 25% | Partially Completed | 30.3% | 56.5% |
| 10 | Project Management & Job Costing | 80.5% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 32.6% | 60.3% |
| 11 | Budgeting & Financial Planning | 85.3% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 33.8% | 62.7% |
| 12 | Supply Chain Management (SCM) | 82.4% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 33.1% | 61.2% |
| 13 | Asset Management | 81.6% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 32.9% | 60.8% |
| 14 | Quality Management (QMS) | 78.9% | 0% | 0% | 50% | 0% | 30% | Partially Completed | 32.7% | 60.4% |
| 15 | Construction / Contract Management | 83.3% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 33.3% | 61.6% |
| 16 | Financial Accounting & Reporting | 81.5% | 0% | 0% | 50% | 0% | 45% | Partially Completed | 34.9% | 64.7% |
| 17 | Compliance, Risk & Audit | 80.6% | 0% | 0% | 50% | 0% | 25% | Partially Completed | 32.7% | 60.3% |

**Counts:** fully completed **0**; partially completed **16**; in progress **1** (System Management); not started **0**; blocked **0**. Weighted module completion: **34.2%** (production scope), **62.3%** (prototype scope).

## 2. Code inventory behind the matrix

| Module | Source lines | View files | Store lines | Store actions | Store collections | L2 / L3 / L4 items | Crashing routes |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| System Management | 21,949 | 20 | 2,974 | 89 | 45 | 10 / 15 / 70 | 0 |
| Business Intelligence & Reporting | 7,418 | 27 | 403 | 17 | 32 | 7 / 7 / 29 | 0 |
| Administration & General Business Management | 9,417 | 9 | 2,027 | 44 | 20 | 8 / 8 / 32 | 0 |
| Banking & Treasury Management | 11,655 | 8 | 1,612 | 36 | 38 | 7 / 7 / 29 | 0 |
| Procurement & Purchasing | 8,634 | 10 | 1,243 | 36 | 22 | 9 / 9 / 30 | 0 |
| Sales & CRM | 7,841 | 9 | 2,066 | 37 | 14 | 8 / 8 / 32 | 0 |
| Inventory & Warehouse Management | 7,221 | 8 | 1,968 | 23 | 16 | 7 / 7 / 28 | 0 |
| Manufacturing / Production | 6,468 | 7 | 2,010 | 15 | 12 | 6 / 6 / 24 | 0 |
| Human Resources (HR) | 8,358 | 8 | 2,487 | 45 | 31 | 7 / 7 / 29 | 3 |
| Project Management & Job Costing | 10,302 | 7 | 1,585 | 32 | 24 | 6 / 6 / 25 | 0 |
| Budgeting & Financial Planning | 5,662 | 5 | 1,710 | 21 | 21 | 5 / 5 / 19 | 0 |
| Supply Chain Management (SCM) | 6,787 | 6 | 1,347 | 19 | 19 | 6 / 6 / 21 | 0 |
| Asset Management | 6,319 | 6 | 1,533 | 19 | 24 | 6 / 6 / 25 | 0 |
| Quality Management (QMS) | 6,439 | 6 | 1,424 | 21 | 22 | 6 / 6 / 22 | 0 |
| Construction / Contract Management | 6,410 | 8 | 1,299 | 16 | 24 | 8 / 8 / 32 | 0 |
| Financial Accounting & Reporting | 5,808 | 9 | 557 | 15 | 21 | 10 / 10 / 46 | 0 |
| Compliance, Risk & Audit | 7,180 | 8 | 1,683 | 24 | 25 | 8 / 8 / 32 | 0 |

Finance's own store is small (557 lines) because its seed data was moved to `data/initialFinanceData.ts` (the repository pilot); the other stores still embed seed data.

## 3. Module-by-module reports

Common to **every** module (verified): the module is a client-side React feature with an in-memory store seeded from fictional data; nine stores also write part of their state to `localStorage` (unencrypted, browser-local); there is no server-side persistence, no API, no database, no authentication, no enforced permissions, no cross-module data flow, and no behavioural test beyond generic route smoke tests unless stated. These gaps are not repeated below; they are P0/P1 findings in report 12 (F-002, F-003, F-006).

### 01 — System Management

- **Status:** In Progress · production 42.1% · prototype 71.2% (UI 90.4%, logic 60%, backend 10%, database 10%, integration 0%, testing 40%)
- **Verified present:** Most advanced module. 20 views, 89 store actions, and the **only** module with backend code: `apps/api` provides companies (list/create/update with audit), `/v1/me`, `/v1/audit-log`, 10 tables with an append-only audit trigger, OIDC verification, idempotency keys, gapless numbering and the Demo Holding seed (54 tests, including PostgreSQL 16 in CI). Audit-trail behaviour is tested (one audit entry per action, StrictMode-safe).
- **Missing or incomplete:** The web app does not call the API (no sign-in, no typed client): the backend slice is not used by any screen. The other ~90 items (users/roles, workflow/approvals, period controls, master data, notifications, integrations, backup, security policies) are client-side mocks. Company switching does not propagate to other modules. The "Backup & Recovery" and "Security" screens simulate controls that do not exist.

### 02 — Business Intelligence & Reporting

- **Status:** Partially Completed · production 36.1% · prototype 67.2% (UI 94.3%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** 27 view files; dashboards, report builder and scheduled-report screens render and execute against an in-module mock data provider; calculated fields use a whitelisted expression evaluator.
- **Missing or incomplete:** BI reads **no data from any other module** (it has its own `mockDataProviders`); source integration is the module's purpose and is absent. `new Function` in the calculated-field evaluator (guarded by a digits-and-operators whitelist). No behavioural tests.

### 03 — Administration & General Business Management

- **Status:** Partially Completed · production 34.5% · prototype 63.1% (UI 78.2%, logic 60%, backend 0%, database 0%, integration 0%, testing 30%)
- **Verified present:** Nine views with a client-side workflow engine (approval limits, SoD blocking) and a behavioural test for stationery issue (stock deducted once; this test found and fixed a real double-deduction).
- **Missing or incomplete:** Workflow/SoD is client-side only and cannot be enforced; seed company name still reads "Artify Future Generation Holding Group SAOC"; a "Task Completion" transaction page contains placeholder wording.

### 04 — Banking & Treasury Management

- **Status:** Partially Completed · production 33.0% · prototype 60.9% (UI 81.8%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** 29 L4 items with views for bank, cash, payments, treasury; a separate workflow engine implementing delegation-of-authority checks client-side.
- **Missing or incomplete:** No bank-feed or statement import, no posting to the general ledger, no reconciliation against Finance (module data is independent); DoA is not enforceable; no behavioural tests.

### 05 — Procurement & Purchasing

- **Status:** Partially Completed · production 30.4% · prototype 55.7% (UI 71.4%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** RFQ → quotation → PO → GRN screens and returns with in-module logic.
- **Missing or incomplete:** No link to Inventory (receipts) or Finance (AP, accruals): GRN does not change stock, invoices do not post. No behavioural tests.

### 06 — Sales & CRM

- **Status:** Partially Completed · production 33.6% · prototype 62.2% (UI 84.5%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** Leads → opportunities → quotations → orders → delivery/billing screens; credit status; complaints.
- **Missing or incomplete:** Orders do not reserve or issue Inventory; invoices do not create Finance receivables; QR/e-invoice payload is a string template. No behavioural tests.

### 07 — Inventory & Warehouse Management

- **Status:** Partially Completed · production 32.3% · prototype 59.5% (UI 79.1%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** Item master, warehouse, stock transactions, control, valuation and traceability screens.
- **Missing or incomplete:** Stock movements are not driven by Procurement receipts, Sales deliveries or Manufacturing issues; valuation does not post to Finance. No behavioural tests.

### 08 — Manufacturing / Production

- **Status:** Partially Completed · production 31.8% · prototype 58.6% (UI 77.3%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** BOM, MPS/MRP, production orders, work centers, output and costing screens.
- **Missing or incomplete:** Material issue/receipt does not touch Inventory; WIP does not post to Finance or Projects. No behavioural tests.

### 09 — Human Resources (HR)

- **Status:** Partially Completed · production 30.3% · prototype 56.5% (UI 79.1%, logic 40%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** 45 store actions covering employee, recruitment, onboarding, attendance/leave, benefits, performance and lifecycle.
- **Missing or incomplete:** **Verified defect:** clicking "Disciplinary Registry" or "Separation & EOSB Gratuity" on Employee Lifecycle, or opening L4 routes 09.07.01.03/.04/.05, shows the crash panel (unguarded `.replace()` on an optional field absent from the seed; the separation cause is unverified). Payroll/WPS posting to Finance is absent; salary and personal data are persisted unencrypted in browser storage.

### 10 — Project Management & Job Costing

- **Status:** Partially Completed · production 32.6% · prototype 60.3% (UI 80.5%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** Project master, planning, costing, procurement, billing and performance (EVM, P&L) screens.
- **Missing or incomplete:** Costs do not flow from Procurement, Inventory, HR or Construction; billing does not create receivables; no behavioural tests.

### 11 — Budgeting & Financial Planning

- **Status:** Partially Completed · production 33.8% · prototype 62.7% (UI 85.3%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** Budget structure, forecasting scenarios, capital and cash budgets, with a (simulated) AI assistant.
- **Missing or incomplete:** No actuals from Finance; no commitment control against Procurement; the "AI" assistant is keyword-matched canned text labelled "Gemini Flash 2.5".

### 12 — Supply Chain Management (SCM)

- **Status:** Partially Completed · production 33.1% · prototype 61.2% (UI 82.4%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** Demand planning, supply planning, logistics network map, import/export screens.
- **Missing or incomplete:** Not connected to Procurement, Inventory or Manufacturing; AI assistant simulated; duty/CIF figures have no currency in several cells.

### 13 — Asset Management

- **Status:** Partially Completed · production 32.9% · prototype 60.8% (UI 81.6%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** Asset master, acquisition, valuation (revaluation, impairment), maintenance, transfer, disposal.
- **Missing or incomplete:** Acquisition and depreciation do not post to Finance (Finance has its own separate fixed-asset list); AI assistant simulated.

### 14 — Quality Management (QMS)

- **Status:** Partially Completed · production 32.7% · prototype 60.4% (UI 78.9%, logic 50%, backend 0%, database 0%, integration 0%, testing 30%)
- **Verified present:** NCR, CAPA, inspection, planning, audit screens; NCR creation has an end-to-end test.
- **Missing or incomplete:** No link to Inventory (quarantine), Procurement (supplier quality) or Manufacturing; AI copilot simulated.

### 15 — Construction / Contract Management

- **Status:** Partially Completed · production 33.3% · prototype 61.6% (UI 83.3%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** Contracts, BOQ, progress billing, variations/claims, bonds, site work and closeout screens.
- **Missing or incomplete:** No link to Projects costing or Finance; AI copilot simulated; earned-value cells have no currency.

### 16 — Financial Accounting & Reporting

- **Status:** Partially Completed · production 34.9% · prototype 64.7% (UI 81.5%, logic 50%, backend 0%, database 0%, integration 0%, testing 45%)
- **Verified present:** Largest test coverage: statements are computed from the ledger by a pure function with 10 tests; posting has 3 StrictMode tests; the seed ledger balances and the balance sheet balances. Chart of accounts uses the shared table.
- **Missing or incomplete:** **Verified integrity defects** (report 07): unbalanced vouchers are accepted and posted, posting into a HARD_CLOSED period is accepted, base-currency amounts are trusted, negative lines are accepted, control accounts are not rolled up after posting, and there is no reversal function. AP/AR/bank/VAT logic is untested; no module posts to the GL.

### 17 — Compliance, Risk & Audit

- **Status:** Partially Completed · production 32.7% · prototype 60.3% (UI 80.6%, logic 50%, backend 0%, database 0%, integration 0%, testing 25%)
- **Verified present:** Regulatory calendar, VAT/tax, COSO/SoD, risk matrix, audit workpapers, PBC tracker, CAPA and fraud-analytics screens.
- **Missing or incomplete:** Benford/anomaly analytics run on in-module sample data, not on real ledger data; SoD rules are not connected to any identity or permission system; no behavioural tests.


---

# 04 — ERP Hierarchy Coverage

Audit date: 2026-12-14.

## 1. Source and limitation

The authoritative `Comprehensive_ERP_Module_Hierarchy-1.md` was **not found** in the repository, any branch, or git history. The hierarchy below is the one the application actually ships (`src/navigation/data/modules_01_05.ts`, `modules_06_10.ts`, `modules_11_17.ts`). The 17 Level-1 names and their numbering **match the 17 modules named in the audit brief exactly**. Level 2–4 names could not be compared with the original document; they are checked here for internal consistency and for what the application does with them. Please supply the original file to complete the comparison.

## 2. Expected versus implemented (against the shipped hierarchy)

| Level | Items | Route resolves to itself | Renders without error | Renders an error panel | Screen distinct from its parent | Same screen as parent (≥90% similar) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| L1 Module | 17 | 17 | 17 | 0 | n/a | n/a |
| L2 Functional area | 124 | 124 | 124 | 0 | n/a (areas are distinct from each other: 0 duplicates) | n/a |
| L3 Process | 129 | 129 | 129 | 0 | 14 | 115 |
| L4 Transaction | 525 | 525 | 522 | 3 | 109 | 416 |
| **Total** | **795** | **795** | **792** | **3** | | |

Structure checks (all pass): 0 duplicate ids or codes; every child code is prefixed by its parent code; every item's route round-trips through `routeToPath`/`pathToRoute`. The hierarchy is shallow at L3: 124 areas contain 129 processes (almost one process per area); the L4 mix is 225 transactions, 122 reports, 99 configuration items, 63 master-data items and 16 workflows.

## 3. What "implemented" means here (and what it does not)

A route that renders does **not** prove a business function. Evidence tiers used:

| Tier | Meaning | Items |
| --- | --- | ---: |
| A | Distinct dedicated screen verified at runtime (L4: unlike its parent; L1–L3: substantive content) | 320 |
| B | Served by the parent area screen; the item's name is found in the module's UI source (exact 304 / most words 218 of 525 L4 items), so the function is *labelled* in the UI, but its behaviour is not individually verified | 469 |
| C | Name only partly found in UI source | 3 |
| D | Crashes at runtime | 3 |
| E | Verified end to end on a server with persistence, authorisation and audit | **0** |

Placeholder screens presented as features: the generic `PlaceholderPageView` is never reached (all 17 modules have runners); one L4 page contains placeholder wording (03.05.01.04 Task Completion). UI-without-backend: all 795. Backend-without-UI: companies and audit-log endpoints (no screen calls them).

## 4. Per-module coverage

| Module | L2 | L3 | L4 | L4 distinct screen (<90% similar to parent) | L4 same as parent | L4 name exact in UI | L4 name mostly in UI | Crashes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| System Management | 10 | 15 | 70 | 43 | 27 | 39 | 31 | 0 |
| Business Intelligence & Reporting | 7 | 7 | 29 | 21 | 8 | 12 | 16 | 0 |
| Administration & General Business Management | 8 | 8 | 32 | 16 | 16 | 9 | 22 | 0 |
| Banking & Treasury Management | 7 | 7 | 29 | 0 | 29 | 18 | 11 | 0 |
| Procurement & Purchasing | 9 | 9 | 30 | 0 | 30 | 10 | 20 | 0 |
| Sales & CRM | 8 | 8 | 32 | 7 | 25 | 21 | 11 | 0 |
| Inventory & Warehouse Management | 7 | 7 | 28 | 0 | 28 | 19 | 9 | 0 |
| Manufacturing / Production | 6 | 6 | 24 | 0 | 24 | 18 | 6 | 0 |
| Human Resources (HR) | 7 | 7 | 29 | 22 | 7 | 20 | 9 | 3 |
| Project Management & Job Costing | 6 | 6 | 25 | 0 | 25 | 13 | 12 | 0 |
| Budgeting & Financial Planning | 5 | 5 | 19 | 0 | 19 | 16 | 3 | 0 |
| Supply Chain Management (SCM) | 6 | 6 | 21 | 0 | 21 | 12 | 9 | 0 |
| Asset Management | 6 | 6 | 25 | 0 | 25 | 15 | 10 | 0 |
| Quality Management (QMS) | 6 | 6 | 22 | 0 | 22 | 11 | 11 | 0 |
| Construction / Contract Management | 8 | 8 | 32 | 0 | 32 | 23 | 9 | 0 |
| Financial Accounting & Reporting | 10 | 10 | 46 | 0 | 46 | 30 | 16 | 0 |
| Compliance, Risk & Audit | 8 | 8 | 32 | 0 | 32 | 18 | 13 | 0 |

"Distinct" in this table means less than 90% word-shingle similarity to the parent screen, the same threshold as section 2 (109 in total). Items 50–90% similar are variants of the parent (for example the same screen with a different tab selected); the strict test used for evidence tier A in section 3 is under 50%.

Reading: in System Management, HR, Business Intelligence and Administration most L4 routes open a specific tab or view, and in Sales & CRM 7 of 32 do; in the other 12 modules (Banking, Procurement, Inventory, Manufacturing, Projects, Budgeting, SCM, Assets, Quality, Construction, Finance, Compliance) **no L4 route has its own screen: each opens the same screen as its area** (the tab is not selected from the URL). Deep-linking to a specific transaction therefore does not work in those modules, although the function is reachable by clicking tabs inside the area screen (a sweep of 120 tab bars / 430 tabs found crashes only in HR).

## 5. Findings from this comparison

- **H-1 (P1)** HR L4 09.07.01.03, 09.07.01.04, 09.07.01.05 crash (report 12 F-007).
- **H-2 (P2)** 416 of 525 L4 routes and 115 of 129 L3 routes render the parent screen (F-013).
- **H-3 (P3)** L3 level is nearly 1:1 with L2; if the original hierarchy has more L3 sub-functions per area they are missing here, which cannot be determined without the original file.
- **H-4 (P3)** One placeholder wording on 03.05.01.04.

## 6. Full Level-4 register (525 items)

Columns: **Screen** = D distinct dedicated screen, P same as parent area screen, X crashes; **Name evidence** = how fully the item name appears in the module's UI source.

| Code | Name | Type | Screen | Name evidence |
| --- | --- | --- | --- | --- |
| 01.01.01.01 | Company Creation | master | P | exact |
| 01.01.01.02 | Company Profile | master | P | exact |
| 01.01.01.03 | Company Information | master | P | exact |
| 01.01.01.04 | Company Logo & Branding | configuration | D | strong |
| 01.01.01.05 | Company Parameters | configuration | P | strong |
| 01.01.02.01 | Branch Creation | master | P | exact |
| 01.01.02.02 | Location Creation | configuration | D | exact |
| 01.01.02.03 | Site Creation | configuration | D | exact |
| 01.01.02.04 | Branch/Location Assignment | configuration | D | exact |
| 01.01.03.01 | Department Setup | configuration | P | exact |
| 01.01.03.02 | Division Setup | configuration | D | exact |
| 01.01.03.03 | Section Setup | configuration | D | exact |
| 01.01.03.04 | Reporting Structure | configuration | D | exact |
| 01.01.04.01 | Fiscal Year Creation | configuration | P | exact |
| 01.01.04.02 | Fiscal Year Opening | transaction | D | exact |
| 01.01.04.03 | Fiscal Year Closing | transaction | D | exact |
| 01.01.04.04 | Year-End Configuration | configuration | P | exact |
| 01.01.05.01 | Period Creation | configuration | P | exact |
| 01.01.05.02 | Period Opening | transaction | P | exact |
| 01.01.05.03 | Period Closing | transaction | D | exact |
| 01.01.05.04 | Period Locking | transaction | D | exact |
| 01.01.06.01 | Group Entity Creation | master | P | exact |
| 01.01.06.02 | Subsidiary & Member Mapping | configuration | P | exact |
| 01.01.06.03 | Multi-Tier Organogram Tree | configuration | P | exact |
| 01.01.06.04 | Consolidation & Ownership Rules | configuration | P | exact |
| 01.02.01.01 | User Management | master | P | strong |
| 01.02.01.02 | Roles & Permissions | configuration | D | strong |
| 01.02.01.03 | User Groups | configuration | D | strong |
| 01.02.01.04 | Segregation of Duties | configuration | D | exact |
| 01.02.01.05 | Access Restrictions | configuration | D | exact |
| 01.03.01.01 | Approval Workflows | workflow | P | exact |
| 01.03.01.02 | Approval Matrix | workflow | D | exact |
| 01.03.01.03 | Delegation of Authority | workflow | D | exact |
| 01.03.01.04 | Approval Limits | configuration | D | strong |
| 01.03.01.05 | Escalation Rules | configuration | D | exact |
| 01.04.01.01 | Fiscal Year | configuration | P | exact |
| 01.04.01.02 | Posting Periods | configuration | P | exact |
| 01.04.01.03 | Document Numbering | configuration | D | exact |
| 01.04.01.04 | Posting Controls | configuration | D | exact |
| 01.04.01.05 | Period Lock / Unlock | transaction | D | strong |
| 01.05.01.01 | Master Data Definitions | configuration | P | strong |
| 01.05.01.02 | Master Data Governance | configuration | P | exact |
| 01.05.01.03 | Duplicate Controls | configuration | D | strong |
| 01.05.01.04 | Data Validation | configuration | D | strong |
| 01.05.01.05 | Master Data Approval | workflow | D | strong |
| 01.06.01.01 | Email Notifications | configuration | D | strong |
| 01.06.01.02 | In-App Notifications | configuration | D | strong |
| 01.06.01.03 | Approval Alerts | workflow | D | strong |
| 01.06.01.04 | Due Date Alerts | configuration | D | strong |
| 01.06.01.05 | Exception Alerts | configuration | D | strong |
| 01.07.01.01 | Audit Trail | report | P | exact |
| 01.07.01.02 | User Activity Logs | report | P | strong |
| 01.07.01.03 | Login History | report | D | exact |
| 01.07.01.04 | Record Change History | report | P | strong |
| 01.07.01.05 | Transaction History | report | P | strong |
| 01.08.01.01 | API Management | configuration | D | strong |
| 01.08.01.02 | External System Integration | configuration | P | strong |
| 01.08.01.03 | Banking Integration | configuration | P | strong |
| 01.08.01.04 | Tax / Government Integration | configuration | P | strong |
| 01.08.01.05 | Integration Logs | report | D | strong |
| 01.09.01.01 | Database Backup | transaction | P | strong |
| 01.09.01.02 | Scheduled Backup | configuration | D | strong |
| 01.09.01.03 | Restore Management | transaction | P | strong |
| 01.09.01.04 | Disaster Recovery | configuration | D | exact |
| 01.09.01.05 | Recovery Logs | report | D | strong |
| 01.10.01.01 | Security Policies | configuration | P | exact |
| 01.10.01.02 | Password Policies | configuration | D | strong |
| 01.10.01.03 | Authentication | configuration | P | exact |
| 01.10.01.04 | Session Management | transaction | D | strong |
| 01.10.01.05 | Security Logs | report | D | strong |
| 02.01.01.01 | Executive Dashboard | report | P | exact |
| 02.01.01.02 | Management Dashboard | report | D | exact |
| 02.01.01.03 | Department Dashboard | report | D | strong |
| 02.01.01.04 | Operational Dashboard | report | D | strong |
| 02.02.01.01 | KPI Definition | configuration | P | exact |
| 02.02.01.02 | KPI Targets | configuration | D | strong |
| 02.02.01.03 | KPI Monitoring | report | D | exact |
| 02.02.01.04 | KPI Scorecards | report | D | strong |
| 02.03.01.01 | Profit & Loss | report | P | exact |
| 02.03.01.02 | Balance Sheet | report | D | exact |
| 02.03.01.03 | Cash Flow | report | D | exact |
| 02.03.01.04 | Financial Analysis | report | D | exact |
| 02.04.01.01 | Sales Reports | report | P | strong |
| 02.04.01.02 | Purchase Reports | report | D | strong |
| 02.04.01.03 | Inventory Reports | report | D | strong |
| 02.04.01.04 | HR Reports | report | D | strong |
| 02.04.01.05 | Project Reports | report | D | strong |
| 02.05.01.01 | Profitability Analysis | report | P | exact |
| 02.05.01.02 | Cost Analysis | report | D | strong |
| 02.05.01.03 | Customer Analytics | report | D | exact |
| 02.05.01.04 | Supplier Analytics | report | D | exact |
| 02.06.01.01 | Budget vs Actual | report | P | exact |
| 02.06.01.02 | Customer Aging | report | D | strong |
| 02.06.01.03 | Supplier Aging | report | D | strong |
| 02.06.01.04 | Variance Analysis | report | D | strong |
| 02.07.01.01 | Custom Report Builder | configuration | P | strong |
| 02.07.01.02 | Drill-Down Reports | report | P | weak |
| 02.07.01.03 | Scheduled Reports | configuration | D | strong |
| 02.07.01.04 | Export & Distribution | transaction | D | strong |
| 03.01.01.01 | General Administration | master | P | strong |
| 03.01.01.02 | Office Services | transaction | D | exact |
| 03.01.01.03 | Stationery Management | transaction | D | exact |
| 03.01.01.04 | Facility Requests | transaction | D | strong |
| 03.02.01.01 | Incoming Correspondence | transaction | P | strong |
| 03.02.01.02 | Outgoing Correspondence | transaction | P | strong |
| 03.02.01.03 | Internal Correspondence | transaction | P | strong |
| 03.02.01.04 | Correspondence Tracking | report | P | strong |
| 03.03.01.01 | Document Registration | transaction | P | strong |
| 03.03.01.02 | Document Control | configuration | P | exact |
| 03.03.01.03 | Document Versioning | transaction | P | strong |
| 03.03.01.04 | Document Archiving | configuration | P | strong |
| 03.04.01.01 | Employee Requests | transaction | P | strong |
| 03.04.01.02 | Department Requests | transaction | P | strong |
| 03.04.01.03 | Administrative Requests | transaction | P | strong |
| 03.04.01.04 | Request Approvals | workflow | P | strong |
| 03.05.01.01 | Task Creation | transaction | P | strong |
| 03.05.01.02 | Task Assignment | transaction | P | strong |
| 03.05.01.03 | Task Tracking | report | P | strong |
| 03.05.01.04 | Task Completion | transaction | D | strong |
| 03.06.01.01 | Meeting Scheduling | transaction | P | strong |
| 03.06.01.02 | Participants | transaction | P | exact |
| 03.06.01.03 | Agenda | transaction | P | exact |
| 03.06.01.04 | Minutes & Actions | transaction | P | exact |
| 03.07.01.01 | Travel Requests | transaction | P | exact |
| 03.07.01.02 | Travel Approvals | workflow | P | strong |
| 03.07.01.03 | Vehicle Requests | transaction | D | strong |
| 03.07.01.04 | Transportation Management | transaction | D | strong |
| 03.08.01.01 | Service Requests | transaction | P | exact |
| 03.08.01.02 | Vendor Service Management | master | P | strong |
| 03.08.01.03 | Office Assets | master | D | exact |
| 03.08.01.04 | Administrative Reporting | report | P | weak |
| 04.01.01.01 | Bank Master | master | P | exact |
| 04.01.01.02 | Bank Accounts | master | P | exact |
| 04.01.01.03 | Bank Account Signatories | master | P | strong |
| 04.01.01.04 | Bank Limits | configuration | P | exact |
| 04.02.01.01 | Cash Accounts | master | P | exact |
| 04.02.01.02 | Cash Receipts | transaction | P | exact |
| 04.02.01.03 | Cash Payments | transaction | P | exact |
| 04.02.01.04 | Cash Position | report | P | exact |
| 04.03.01.01 | Bank Payments | transaction | P | strong |
| 04.03.01.02 | Cheque Payments | transaction | P | strong |
| 04.03.01.03 | Electronic Payments | transaction | P | exact |
| 04.03.01.04 | Payment Approvals | workflow | P | exact |
| 04.04.01.01 | Customer Receipts | transaction | P | exact |
| 04.04.01.02 | Other Receipts | transaction | P | exact |
| 04.04.01.03 | Deposits | transaction | P | exact |
| 04.04.01.04 | Receipt Allocation | transaction | P | exact |
| 04.05.01.01 | Bank Statement Import | transaction | P | strong |
| 04.05.01.02 | Automatic Matching | transaction | P | strong |
| 04.05.01.03 | Manual Reconciliation | transaction | P | strong |
| 04.05.01.04 | Reconciliation Adjustments | transaction | P | exact |
| 04.06.01.01 | Petty Cash Accounts | master | P | strong |
| 04.06.01.02 | Petty Cash Advances | transaction | P | strong |
| 04.06.01.03 | Petty Cash Expenses | transaction | P | strong |
| 04.06.01.04 | Petty Cash Reconciliation | transaction | P | strong |
| 04.07.01.01 | Cash Flow Forecast | report | P | exact |
| 04.07.01.02 | Treasury Position | report | P | exact |
| 04.07.01.03 | Bank Facilities | master | P | strong |
| 04.07.01.04 | Bank Charges | transaction | P | exact |
| 04.07.01.05 | Post-Dated Cheques | transaction | P | exact |
| 05.01.01.01 | Procurement Plan | configuration | P | exact |
| 05.01.01.02 | Purchase Forecast | report | P | exact |
| 05.01.01.03 | Procurement Budget | configuration | P | exact |
| 05.02.01.01 | Requisition Creation | transaction | P | strong |
| 05.02.01.02 | Requisition Approval | workflow | P | strong |
| 05.02.01.03 | Requisition Tracking | report | P | strong |
| 05.03.01.01 | RFQ Creation | transaction | P | strong |
| 05.03.01.02 | Supplier Invitation | transaction | P | strong |
| 05.03.01.03 | RFQ Response | transaction | P | strong |
| 05.04.01.01 | Quotation Entry | transaction | P | exact |
| 05.04.01.02 | Quotation Comparison | report | P | strong |
| 05.04.01.03 | Supplier Selection | workflow | P | strong |
| 05.05.01.01 | Standard Purchase Order | transaction | P | exact |
| 05.05.01.02 | Blanket Purchase Order | transaction | P | strong |
| 05.05.01.03 | Purchase Order Approval | workflow | P | strong |
| 05.05.01.04 | Purchase Order Tracking | report | P | strong |
| 05.06.01.01 | Goods Receipt | transaction | P | exact |
| 05.06.01.02 | Service Receipt | transaction | P | strong |
| 05.06.01.03 | Receipt Inspection | transaction | P | strong |
| 05.07.01.01 | Supplier Invoice | transaction | P | exact |
| 05.07.01.02 | Invoice Verification | transaction | P | strong |
| 05.07.01.03 | Invoice Matching | transaction | P | strong |
| 05.07.01.04 | Invoice Approval | workflow | P | strong |
| 05.08.01.01 | Goods Return | transaction | P | exact |
| 05.08.01.02 | Service Return | transaction | P | strong |
| 05.08.01.03 | Supplier Debit Note | transaction | P | exact |
| 05.09.01.01 | Supplier Master | master | P | exact |
| 05.09.01.02 | Supplier Evaluation | report | P | strong |
| 05.09.01.03 | Supplier Contracts | master | P | strong |
| 05.09.01.04 | Supplier Performance | report | P | strong |
| 06.01.01.01 | Lead Capture | transaction | P | exact |
| 06.01.01.02 | Lead Qualification | transaction | P | exact |
| 06.01.01.03 | Lead Assignment | transaction | P | strong |
| 06.01.01.04 | Lead Conversion | transaction | P | exact |
| 06.02.01.01 | Customer Master | master | P | exact |
| 06.02.01.02 | Contact Management | master | P | strong |
| 06.02.01.03 | Customer Classification | configuration | P | strong |
| 06.02.01.04 | Customer Credit Limits | configuration | P | strong |
| 06.03.01.01 | Sales Opportunities | transaction | D | exact |
| 06.03.01.02 | Sales Pipeline | report | P | exact |
| 06.03.01.03 | Opportunity Stages | configuration | D | exact |
| 06.03.01.04 | Opportunity Forecast | report | D | strong |
| 06.04.01.01 | Calls | transaction | P | exact |
| 06.04.01.02 | Meetings | transaction | P | exact |
| 06.04.01.03 | Follow-ups | transaction | P | exact |
| 06.04.01.04 | Tasks | transaction | P | exact |
| 06.05.01.01 | Quotation Creation | transaction | P | strong |
| 06.05.01.02 | Pricing | configuration | P | exact |
| 06.05.01.03 | Discounts | configuration | P | exact |
| 06.05.01.04 | Quotation Approval | workflow | P | strong |
| 06.06.01.01 | Sales Order | transaction | P | exact |
| 06.06.01.02 | Order Approval | workflow | P | strong |
| 06.06.01.03 | Order Fulfilment | transaction | P | strong |
| 06.06.01.04 | Order Tracking | report | P | strong |
| 06.07.01.01 | Delivery Note | transaction | P | exact |
| 06.07.01.02 | AR Invoice | transaction | P | exact |
| 06.07.01.03 | Credit Note | transaction | P | exact |
| 06.07.01.04 | Customer Advances | transaction | D | exact |
| 06.08.01.01 | Customer Complaints | transaction | P | exact |
| 06.08.01.02 | Service Requests | transaction | P | exact |
| 06.08.01.03 | Customer Follow-up | transaction | P | strong |
| 06.08.01.04 | CRM Analytics | report | P | exact |
| 07.01.01.01 | Item Master | master | P | exact |
| 07.01.01.02 | Item Categories | configuration | P | exact |
| 07.01.01.03 | Units of Measure | configuration | P | exact |
| 07.01.01.04 | Item Attributes | configuration | P | exact |
| 07.02.01.01 | Warehouse Master | master | P | strong |
| 07.02.01.02 | Bin Locations | master | P | exact |
| 07.02.01.03 | Warehouse Zones | configuration | P | exact |
| 07.02.01.04 | Warehouse Capacity | report | P | strong |
| 07.03.01.01 | Opening Stock | transaction | P | exact |
| 07.03.01.02 | Goods Receipt | transaction | P | exact |
| 07.03.01.03 | Goods Issue | transaction | P | exact |
| 07.03.01.04 | Stock Transfer | transaction | P | exact |
| 07.03.01.05 | Stock Adjustment | transaction | P | exact |
| 07.04.01.01 | Purchase Return | transaction | P | exact |
| 07.04.01.02 | Sales Return | transaction | P | exact |
| 07.04.01.03 | Return Inspection | transaction | P | exact |
| 07.05.01.01 | Stock Reservation | transaction | P | exact |
| 07.05.01.02 | Reorder Levels | configuration | P | strong |
| 07.05.01.03 | Min / Max Levels | configuration | P | strong |
| 07.05.01.04 | Inventory Counting | transaction | P | strong |
| 07.06.01.01 | Batch Management | master | P | strong |
| 07.06.01.02 | Serial Number Management | master | P | strong |
| 07.06.01.03 | Expiry Management | report | P | exact |
| 07.06.01.04 | Lot Tracking | report | P | strong |
| 07.07.01.01 | Inventory Valuation | report | P | exact |
| 07.07.01.02 | Stock Aging | report | P | exact |
| 07.07.01.03 | Stock Movement | report | P | exact |
| 07.07.01.04 | Inventory Reports | report | P | strong |
| 08.01.01.01 | Bill of Materials | master | P | exact |
| 08.01.01.02 | BOM Versions | master | P | exact |
| 08.01.01.03 | Routing | master | P | exact |
| 08.01.01.04 | Production Specifications | master | P | exact |
| 08.02.01.01 | Production Forecast | report | P | strong |
| 08.02.01.02 | Production Plan | transaction | P | exact |
| 08.02.01.03 | Capacity Planning | report | P | exact |
| 08.02.01.04 | MRP | transaction | P | exact |
| 08.03.01.01 | Work Orders | transaction | P | exact |
| 08.03.01.02 | Production Orders | transaction | P | exact |
| 08.03.01.03 | Material Issue | transaction | P | exact |
| 08.03.01.04 | Material Return | transaction | P | exact |
| 08.04.01.01 | Work Center Master | master | P | strong |
| 08.04.01.02 | Machine Capacity | configuration | P | exact |
| 08.04.01.03 | Labor Capacity | configuration | P | exact |
| 08.04.01.04 | Work Center Scheduling | transaction | P | strong |
| 08.05.01.01 | Production Receipt | transaction | P | exact |
| 08.05.01.02 | By-Products | transaction | P | exact |
| 08.05.01.03 | Scrap Management | transaction | P | exact |
| 08.05.01.04 | Production Completion | transaction | P | strong |
| 08.06.01.01 | Material Cost | report | P | exact |
| 08.06.01.02 | Labor Cost | report | P | exact |
| 08.06.01.03 | Machine Cost | report | P | strong |
| 08.06.01.04 | Production Variance | report | P | strong |
| 09.01.01.01 | Employee Master | master | P | exact |
| 09.01.01.02 | Employee Documents | master | D | strong |
| 09.01.01.03 | Organization Chart | report | D | strong |
| 09.01.01.04 | Employee Contracts | master | D | strong |
| 09.02.01.01 | Job Requisition | transaction | P | exact |
| 09.02.01.02 | Applicant Tracking | transaction | D | exact |
| 09.02.01.03 | Interview Management | transaction | D | strong |
| 09.02.01.04 | Recruitment Selection | transaction | D | strong |
| 09.03.01.01 | Joining Process | transaction | P | exact |
| 09.03.01.02 | Document Collection | transaction | D | exact |
| 09.03.01.03 | Employee Induction | transaction | D | strong |
| 09.03.01.04 | Asset Assignment | transaction | D | exact |
| 09.04.01.01 | Attendance | transaction | P | exact |
| 09.04.01.02 | Leave Management | transaction | D | exact |
| 09.04.01.03 | Holidays | configuration | D | exact |
| 09.04.01.04 | Overtime | transaction | D | exact |
| 09.05.01.01 | Benefits | master | P | exact |
| 09.05.01.02 | Employee Loans | transaction | D | exact |
| 09.05.01.03 | Employee Advances | transaction | D | strong |
| 09.05.01.04 | Insurance | master | D | exact |
| 09.06.01.01 | Performance Management | configuration | D | strong |
| 09.06.01.02 | Training | transaction | D | exact |
| 09.06.01.03 | Career Development | master | D | exact |
| 09.06.01.04 | Performance Reviews | transaction | P | exact |
| 09.07.01.01 | Transfers | transaction | P | exact |
| 09.07.01.02 | Promotions | transaction | D | exact |
| 09.07.01.03 | Disciplinary Management | transaction | X | strong |
| 09.07.01.04 | Employee Separation | transaction | X | exact |
| 09.07.01.05 | End of Service | transaction | X | exact |
| 10.01.01.01 | Project Master | master | P | exact |
| 10.01.01.02 | Project Classification | configuration | P | exact |
| 10.01.01.03 | Project Phases | master | P | exact |
| 10.01.01.04 | Project Activities | master | P | strong |
| 10.02.01.01 | Project Schedule | transaction | P | strong |
| 10.02.01.02 | Resource Planning | transaction | P | strong |
| 10.02.01.03 | Project Budget | configuration | P | exact |
| 10.02.01.04 | Project Forecast | report | P | strong |
| 10.03.01.01 | Cost Codes | master | P | exact |
| 10.03.01.02 | Material Cost | transaction | P | strong |
| 10.03.01.03 | Labor Cost | transaction | P | exact |
| 10.03.01.04 | Equipment Cost | transaction | P | strong |
| 10.04.01.01 | Project Purchase Requisition | transaction | P | strong |
| 10.04.01.02 | Project Purchase Orders | transaction | P | exact |
| 10.04.01.03 | Project Materials | transaction | P | strong |
| 10.04.01.04 | Subcontractor Cost | transaction | P | strong |
| 10.05.01.01 | Project Revenue | configuration | P | strong |
| 10.05.01.02 | Project Billing | transaction | P | exact |
| 10.05.01.03 | Progress Billing | transaction | P | exact |
| 10.05.01.04 | Customer Invoicing | transaction | P | strong |
| 10.06.01.01 | Project Commitments | report | P | strong |
| 10.06.01.02 | Project Profitability | report | P | exact |
| 10.06.01.03 | Project P&L | report | P | exact |
| 10.06.01.04 | Project Cash Flow | report | P | exact |
| 10.06.01.05 | Project Progress | report | P | exact |
| 11.01.01.01 | Annual Budget | configuration | P | exact |
| 11.01.01.02 | Department Budget | configuration | P | exact |
| 11.01.01.03 | Project Budget | configuration | P | exact |
| 11.01.01.04 | Cost Center Budget | configuration | P | exact |
| 11.02.01.01 | Revenue Budget | configuration | P | exact |
| 11.02.01.02 | Expense Budget | configuration | P | exact |
| 11.02.01.03 | Operating Cost Budget | configuration | P | exact |
| 11.03.01.01 | CAPEX Budget | configuration | P | exact |
| 11.03.01.02 | Cash Flow Budget | report | P | exact |
| 11.03.01.03 | Financing Budget | configuration | P | strong |
| 11.04.01.01 | Budget Allocation | transaction | P | exact |
| 11.04.01.02 | Budget Approval | workflow | P | exact |
| 11.04.01.03 | Budget Consumption | report | P | exact |
| 11.04.01.04 | Budget Restrictions | configuration | P | strong |
| 11.05.01.01 | Budget vs Actual | report | P | exact |
| 11.05.01.02 | Forecasting | report | P | exact |
| 11.05.01.03 | Rolling Forecast | report | P | exact |
| 11.05.01.04 | Variance Analysis | report | P | strong |
| 11.05.01.05 | Scenario Planning | transaction | P | exact |
| 12.01.01.01 | Demand Forecasting | report | P | exact |
| 12.01.01.02 | Demand Analysis | report | P | exact |
| 12.01.01.03 | Demand Consolidation | transaction | P | exact |
| 12.02.01.01 | Supply Forecast | report | P | exact |
| 12.02.01.02 | Supply Allocation | transaction | P | exact |
| 12.02.01.03 | Supply Optimization | transaction | P | strong |
| 12.03.01.01 | MRP | transaction | P | exact |
| 12.03.01.02 | Procurement Planning | configuration | P | strong |
| 12.03.01.03 | Inventory Planning | configuration | P | strong |
| 12.04.01.01 | Logistics Planning | transaction | P | strong |
| 12.04.01.02 | Shipment Planning | transaction | P | exact |
| 12.04.01.03 | Transportation Management | transaction | P | strong |
| 12.04.01.04 | Shipment Tracking | report | P | exact |
| 12.05.01.01 | Import Management | transaction | P | strong |
| 12.05.01.02 | Export Management | transaction | P | strong |
| 12.05.01.03 | Customs Documentation | master | P | strong |
| 12.05.01.04 | Trade Compliance | configuration | P | exact |
| 12.06.01.01 | Warehouse Planning | configuration | P | strong |
| 12.06.01.02 | Distribution Planning | transaction | P | exact |
| 12.06.01.03 | Delivery Management | transaction | P | exact |
| 12.06.01.04 | Supply Chain Analytics | report | P | exact |
| 13.01.01.01 | Asset Master | master | P | exact |
| 13.01.01.02 | Asset Categories | configuration | P | exact |
| 13.01.01.03 | Asset Register | report | P | exact |
| 13.01.01.04 | Asset Classification | configuration | P | strong |
| 13.02.01.01 | Asset Purchase | transaction | P | strong |
| 13.02.01.02 | Asset Capitalization | transaction | P | exact |
| 13.02.01.03 | Asset Construction | transaction | P | strong |
| 13.02.01.04 | Asset Opening Balance | transaction | P | exact |
| 13.03.01.01 | Asset Assignment | transaction | P | exact |
| 13.03.01.02 | Asset Transfer | transaction | P | strong |
| 13.03.01.03 | Asset Location | transaction | P | strong |
| 13.03.01.04 | Custodian Management | master | P | strong |
| 13.04.01.01 | Depreciation | transaction | P | exact |
| 13.04.01.02 | Asset Revaluation | transaction | P | exact |
| 13.04.01.03 | Asset Impairment | transaction | P | exact |
| 13.04.01.04 | Asset Valuation | report | P | exact |
| 13.05.01.01 | Preventive Maintenance | configuration | P | exact |
| 13.05.01.02 | Corrective Maintenance | transaction | P | strong |
| 13.05.01.03 | Maintenance Schedule | report | P | exact |
| 13.05.01.04 | Maintenance Cost | report | P | exact |
| 13.06.01.01 | Asset Disposal | transaction | P | exact |
| 13.06.01.02 | Asset Sale | transaction | P | strong |
| 13.06.01.03 | Asset Verification | transaction | P | strong |
| 13.06.01.04 | Asset Insurance | master | P | exact |
| 13.06.01.05 | Asset Reports | report | P | strong |
| 14.01.01.01 | Quality Standards | master | P | exact |
| 14.01.01.02 | Quality Policies | master | P | exact |
| 14.01.01.03 | Quality Specifications | configuration | P | strong |
| 14.02.01.01 | Quality Plans | configuration | P | strong |
| 14.02.01.02 | Inspection Plans | configuration | P | exact |
| 14.02.01.03 | Quality Checklists | master | P | exact |
| 14.02.01.04 | Sampling Plans | configuration | P | exact |
| 14.03.01.01 | Incoming Inspection | transaction | P | exact |
| 14.03.01.02 | In-Process Inspection | transaction | P | strong |
| 14.03.01.03 | Final Inspection | transaction | P | strong |
| 14.03.01.04 | Material Testing | transaction | P | strong |
| 14.04.01.01 | NCR | transaction | P | exact |
| 14.04.01.02 | Defect Management | configuration | P | strong |
| 14.04.01.03 | Non-Conformance Tracking | report | P | strong |
| 14.05.01.01 | Corrective Actions | transaction | P | exact |
| 14.05.01.02 | Preventive Actions | transaction | P | strong |
| 14.05.01.03 | Root Cause Analysis | transaction | P | exact |
| 14.05.01.04 | CAPA Tracking | report | P | strong |
| 14.06.01.01 | Quality Audits | transaction | P | exact |
| 14.06.01.02 | Supplier Quality | report | P | exact |
| 14.06.01.03 | Quality Certificates | master | P | strong |
| 14.06.01.04 | Quality KPIs | report | P | strong |
| 15.01.01.01 | Contract Master | master | P | strong |
| 15.01.01.02 | Client Contracts | master | P | strong |
| 15.01.01.03 | Subcontracts | master | P | exact |
| 15.01.01.04 | Contract Terms | configuration | P | exact |
| 15.02.01.01 | BOQ | master | P | exact |
| 15.02.01.02 | BOQ Rate Management | configuration | P | strong |
| 15.02.01.03 | BOQ Revision | transaction | P | exact |
| 15.02.01.04 | BOQ Quantity Tracking | report | P | strong |
| 15.03.01.01 | Site Management | configuration | P | strong |
| 15.03.01.02 | Work Orders | transaction | P | exact |
| 15.03.01.03 | Project Milestones | report | P | exact |
| 15.03.01.04 | Site Activities | transaction | P | strong |
| 15.04.01.01 | Progress Measurement | transaction | P | strong |
| 15.04.01.02 | Interim Payment Certificate | transaction | P | exact |
| 15.04.01.03 | Progress Billing | transaction | P | exact |
| 15.04.01.04 | Subcontractor Billing | transaction | P | exact |
| 15.05.01.01 | Retention | report | P | exact |
| 15.05.01.02 | Advance Payment | transaction | P | exact |
| 15.05.01.03 | Advance Recovery | transaction | P | exact |
| 15.05.01.04 | Contract Costing | report | P | exact |
| 15.05.01.05 | Contract Profitability | report | P | exact |
| 15.06.01.01 | Performance Bonds | master | P | exact |
| 15.06.01.02 | Retention Bonds | master | P | strong |
| 15.06.01.03 | Bank Guarantees | master | P | exact |
| 15.07.01.01 | Variations | transaction | P | exact |
| 15.07.01.02 | Claims | transaction | P | exact |
| 15.07.01.03 | Extension of Time | transaction | P | exact |
| 15.07.01.04 | Liquidated Damages | report | P | exact |
| 15.08.01.01 | Final Account | transaction | P | exact |
| 15.08.01.02 | Contract Completion | transaction | P | strong |
| 15.08.01.03 | Final Retention Release | transaction | P | exact |
| 15.08.01.04 | Contract Closeout | transaction | P | exact |
| 16.01.01.01 | Chart of Accounts | master | P | exact |
| 16.01.01.02 | Journal Entries | transaction | P | exact |
| 16.01.01.03 | Recurring Journals | configuration | P | exact |
| 16.01.01.04 | General Ledger | report | P | exact |
| 16.02.01.01 | Supplier Invoices | transaction | P | exact |
| 16.02.01.02 | Invoice Verification | transaction | P | strong |
| 16.02.01.03 | VAT Calculation | transaction | P | strong |
| 16.02.01.04 | Invoice Approval | workflow | P | strong |
| 16.02.01.05 | Posting to GL | transaction | P | strong |
| 16.02.01.06 | Payment Due Date | report | P | exact |
| 16.03.01.01 | Customer Invoices | transaction | P | exact |
| 16.03.01.02 | Credit Notes | transaction | P | exact |
| 16.03.01.03 | Customer Receipts | transaction | P | exact |
| 16.03.01.04 | Receipt Allocation | transaction | P | strong |
| 16.03.01.05 | Customer Aging | report | P | strong |
| 16.04.01.01 | Cash Transactions | transaction | P | strong |
| 16.04.01.02 | Bank Transactions | transaction | P | exact |
| 16.04.01.03 | Bank Reconciliation | transaction | P | exact |
| 16.04.01.04 | Cash & Bank Balances | report | P | strong |
| 16.05.01.01 | Asset Capitalization | transaction | P | exact |
| 16.05.01.02 | Depreciation | transaction | P | exact |
| 16.05.01.03 | Asset Disposal | transaction | P | exact |
| 16.05.01.04 | Asset Accounting | report | P | strong |
| 16.06.01.01 | Accruals | transaction | P | exact |
| 16.06.01.02 | Prepayments | transaction | P | exact |
| 16.06.01.03 | Provisions | transaction | P | exact |
| 16.06.01.04 | Period Closing | transaction | P | exact |
| 16.06.01.05 | Year-End Closing | transaction | P | exact |
| 16.07.01.01 | Cost Centers | master | P | exact |
| 16.07.01.02 | Profit Centers | master | P | exact |
| 16.07.01.03 | Cost Allocation | transaction | P | exact |
| 16.07.01.04 | Cost Analysis | report | P | exact |
| 16.08.01.01 | VAT Accounting | configuration | P | strong |
| 16.08.01.02 | Input VAT | report | P | exact |
| 16.08.01.03 | Output VAT | report | P | exact |
| 16.08.01.04 | Tax Adjustments | transaction | P | strong |
| 16.08.01.05 | Tax Reporting | report | P | strong |
| 16.09.01.01 | Intercompany Transactions | transaction | P | exact |
| 16.09.01.02 | Intercompany Reconciliation | report | P | strong |
| 16.09.01.03 | Foreign Currency | configuration | P | exact |
| 16.09.01.04 | Exchange Gain / Loss | transaction | P | strong |
| 16.10.01.01 | Trial Balance | report | P | exact |
| 16.10.01.02 | Profit & Loss | report | P | strong |
| 16.10.01.03 | Balance Sheet | report | P | exact |
| 16.10.01.04 | Cash Flow Statement | report | P | strong |
| 16.10.01.05 | Financial Statements | report | P | exact |
| 17.01.01.01 | Regulatory Requirements | master | P | exact |
| 17.01.01.02 | Compliance Calendar | report | P | exact |
| 17.01.01.03 | Compliance Monitoring | report | P | exact |
| 17.02.01.01 | VAT Compliance | report | P | strong |
| 17.02.01.02 | Tax Compliance | report | P | exact |
| 17.02.01.03 | Tax Returns | master | P | exact |
| 17.02.01.04 | Statutory Reporting | report | P | exact |
| 17.03.01.01 | Control Framework | master | P | exact |
| 17.03.01.02 | Approval Controls | report | P | exact |
| 17.03.01.03 | Segregation of Duties | report | P | exact |
| 17.03.01.04 | Control Testing | transaction | P | exact |
| 17.04.01.01 | Risk Register | master | P | exact |
| 17.04.01.02 | Risk Assessment | transaction | P | exact |
| 17.04.01.03 | Risk Rating | report | P | strong |
| 17.04.01.04 | Risk Mitigation | transaction | P | strong |
| 17.05.01.01 | Audit Planning | configuration | P | exact |
| 17.05.01.02 | Audit Programs | master | P | exact |
| 17.05.01.03 | Audit Testing | transaction | P | strong |
| 17.05.01.04 | Audit Findings | transaction | P | exact |
| 17.06.01.01 | Audit Requests | transaction | P | strong |
| 17.06.01.02 | Auditor Information | master | P | strong |
| 17.06.01.03 | Audit Evidence | transaction | P | strong |
| 17.06.01.04 | Audit Responses | transaction | P | strong |
| 17.07.01.01 | Corrective Actions | transaction | P | exact |
| 17.07.01.02 | Action Plans | transaction | P | strong |
| 17.07.01.03 | Action Tracking | report | P | strong |
| 17.07.01.04 | Closure Verification | transaction | P | exact |
| 17.08.01.01 | Fraud Monitoring | report | P | strong |
| 17.08.01.02 | Exception Monitoring | report | P | strong |
| 17.08.01.03 | Policy Compliance | report | P | strong |
| 17.08.01.04 | Document Retention | configuration | P | exact |
| 17.08.01.05 | Compliance Dashboard | report | P | weak |

## 7. Level 1–3 register (270 items)

| Level | Code | Name | Renders | Content |
| --- | --- | --- | --- | --- |
| L1 | 01 | 01 — SYSTEM MANAGEMENT | yes | table/form/chart |
| L2 | 01.01 | Company & Organization Setup | yes | cards/text |
| L3 | 01.01.01 | Company Setup | yes | table/form/chart |
| L3 | 01.01.02 | Branch & Location Setup | yes | table/form/chart |
| L3 | 01.01.03 | Organizational Structure | yes | table/form/chart |
| L3 | 01.01.04 | Fiscal Year | yes | cards/text |
| L3 | 01.01.05 | Posting Periods | yes | table/form/chart |
| L3 | 01.01.06 | Group & Holding Hierarchy | yes | cards/text |
| L2 | 01.02 | User & Access Management | yes | table/form/chart |
| L3 | 01.02.01 | User & Access Controls | yes | table/form/chart |
| L2 | 01.03 | Workflow & Approval Management | yes | table/form/chart |
| L3 | 01.03.01 | Approval Engines & Matrices | yes | table/form/chart |
| L2 | 01.04 | Financial & Period Controls | yes | table/form/chart |
| L3 | 01.04.01 | Posting & Period Governance | yes | table/form/chart |
| L2 | 01.05 | Master Data Management | yes | table/form/chart |
| L3 | 01.05.01 | Master Data Governance | yes | table/form/chart |
| L2 | 01.06 | Notifications & System Alerts | yes | cards/text |
| L3 | 01.06.01 | Notification Engines | yes | cards/text |
| L2 | 01.07 | Audit Trail & Activity Monitoring | yes | table/form/chart |
| L3 | 01.07.01 | Forensic Audit Logging | yes | table/form/chart |
| L2 | 01.08 | Integration & API Management | yes | table/form/chart |
| L3 | 01.08.01 | API Gateways & Integrations | yes | table/form/chart |
| L2 | 01.09 | Backup & Recovery | yes | table/form/chart |
| L3 | 01.09.01 | Disaster Recovery & Snapshots | yes | table/form/chart |
| L2 | 01.10 | Security Management | yes | table/form/chart |
| L3 | 01.10.01 | Security Governance & Policies | yes | table/form/chart |
| L1 | 02 | 02 — BUSINESS INTELLIGENCE & REPORTING | yes | table/form/chart |
| L2 | 02.01 | Management Dashboards | yes | table/form/chart |
| L3 | 02.01.01 | Executive & Departmental Dashboards | yes | table/form/chart |
| L2 | 02.02 | KPI Management | yes | cards/text |
| L3 | 02.02.01 | Target Definition & Scorecards | yes | cards/text |
| L2 | 02.03 | Financial Reporting | yes | table/form/chart |
| L3 | 02.03.01 | Statutory & Management Accounts | yes | table/form/chart |
| L2 | 02.04 | Operational Reporting | yes | table/form/chart |
| L3 | 02.04.01 | Functional Domain Reports | yes | table/form/chart |
| L2 | 02.05 | Management Analysis | yes | table/form/chart |
| L3 | 02.05.01 | Strategic Profitability & Analytics | yes | table/form/chart |
| L2 | 02.06 | Variance & Aging Analysis | yes | table/form/chart |
| L3 | 02.06.01 | Variance & Aging Schedules | yes | table/form/chart |
| L2 | 02.07 | Report Builder | yes | cards/text |
| L3 | 02.07.01 | Ad-Hoc Design & Delivery | yes | cards/text |
| L1 | 03 | 03 — ADMINISTRATION & GENERAL BUSINESS MANAGEMENT | yes | table/form/chart |
| L2 | 03.01 | Office Administration | yes | cards/text |
| L3 | 03.01.01 | Facility & Office Services | yes | cards/text |
| L2 | 03.02 | Correspondence Management | yes | table/form/chart |
| L3 | 03.02.01 | Official Mail & Letters | yes | table/form/chart |
| L2 | 03.03 | Document Management | yes | table/form/chart |
| L3 | 03.03.01 | DMS & Digital Archiving | yes | table/form/chart |
| L2 | 03.04 | Internal Requests | yes | table/form/chart |
| L3 | 03.04.01 | Service Ticketing & Approvals | yes | table/form/chart |
| L2 | 03.05 | Task & Activity Management | yes | cards/text |
| L3 | 03.05.01 | Task Orchestration & Tracking | yes | cards/text |
| L2 | 03.06 | Meeting Management | yes | cards/text |
| L3 | 03.06.01 | Meetings & Minutes of Meeting (MoM) | yes | cards/text |
| L2 | 03.07 | Travel & Transportation Administration | yes | table/form/chart |
| L3 | 03.07.01 | Business Travel & Fleet Pooling | yes | table/form/chart |
| L2 | 03.08 | General Business Services | yes | cards/text |
| L3 | 03.08.01 | Office Facilities & Services | yes | cards/text |
| L1 | 04 | 04 — BANKING & TREASURY MANAGEMENT | yes | table/form/chart |
| L2 | 04.01 | Bank Management | yes | cards/text |
| L3 | 04.01.01 | Bank Master & Mandates | yes | cards/text |
| L2 | 04.02 | Cash Management | yes | cards/text |
| L3 | 04.02.01 | Physical Cash & Positions | yes | cards/text |
| L2 | 04.03 | Payment Management | yes | table/form/chart |
| L3 | 04.03.01 | Disbursements & Payment Runs | yes | table/form/chart |
| L2 | 04.04 | Receipt Management | yes | table/form/chart |
| L3 | 04.04.01 | Receipting & Collections | yes | table/form/chart |
| L2 | 04.05 | Bank Reconciliation | yes | table/form/chart |
| L3 | 04.05.01 | Statement Matching & Reconciliation | yes | table/form/chart |
| L2 | 04.06 | Petty Cash | yes | cards/text |
| L3 | 04.06.01 | Imprest Funds & Petty Cash | yes | cards/text |
| L2 | 04.07 | Treasury Management | yes | table/form/chart |
| L3 | 04.07.01 | Liquidity & PDC Vault | yes | table/form/chart |
| L1 | 05 | 05 — PROCUREMENT & PURCHASING | yes | cards/text |
| L2 | 05.01 | Purchase Planning | yes | table/form/chart |
| L3 | 05.01.01 | Procurement Strategy & Forecasting | yes | table/form/chart |
| L2 | 05.02 | Purchase Requisition | yes | table/form/chart |
| L3 | 05.02.01 | Requisitions & Approval Routing | yes | table/form/chart |
| L2 | 05.03 | Request for Quotation | yes | cards/text |
| L3 | 05.03.01 | Tenders & RFQ Sourcing | yes | cards/text |
| L2 | 05.04 | Supplier Quotation | yes | table/form/chart |
| L3 | 05.04.01 | Bid Comparison & Award | yes | table/form/chart |
| L2 | 05.05 | Purchase Orders | yes | cards/text |
| L3 | 05.05.01 | Purchase Order Execution | yes | cards/text |
| L2 | 05.06 | Purchasing Receipts | yes | cards/text |
| L3 | 05.06.01 | Receiving & Inspection | yes | cards/text |
| L2 | 05.07 | Purchase Invoice | yes | cards/text |
| L3 | 05.07.01 | Accounts Payable Invoicing | yes | cards/text |
| L2 | 05.08 | Purchase Returns | yes | cards/text |
| L3 | 05.08.01 | Vendor Returns & Debit Notes | yes | cards/text |
| L2 | 05.09 | Supplier Management | yes | table/form/chart |
| L3 | 05.09.01 | Vendor Lifecycle & Evaluation | yes | table/form/chart |
| L1 | 06 | 06 — SALES & CRM | yes | table/form/chart |
| L2 | 06.01 | Lead Management | yes | table/form/chart |
| L3 | 06.01.01 | Lead Qualification & Funnel | yes | table/form/chart |
| L2 | 06.02 | Customer Management | yes | cards/text |
| L3 | 06.02.01 | Customer Master & Credit | yes | cards/text |
| L2 | 06.03 | Opportunity Management | yes | cards/text |
| L3 | 06.03.01 | Pipeline & Opportunity Stages | yes | cards/text |
| L2 | 06.04 | Sales Activities | yes | cards/text |
| L3 | 06.04.01 | Client Engagements & Interactions | yes | cards/text |
| L2 | 06.05 | Sales Quotations | yes | table/form/chart |
| L3 | 06.05.01 | Quotation Generation & Pricing | yes | table/form/chart |
| L2 | 06.06 | Sales Orders | yes | table/form/chart |
| L3 | 06.06.01 | Sales Order Processing | yes | table/form/chart |
| L2 | 06.07 | Delivery & Billing | yes | table/form/chart |
| L3 | 06.07.01 | Dispatch, Invoicing & Advances | yes | table/form/chart |
| L2 | 06.08 | Customer Service | yes | cards/text |
| L3 | 06.08.01 | Service Ticketing & Satisfaction | yes | cards/text |
| L1 | 07 | 07 — INVENTORY & WAREHOUSE MANAGEMENT | yes | cards/text |
| L2 | 07.01 | Item Master | yes | table/form/chart |
| L3 | 07.01.01 | SKU & Category Management | yes | table/form/chart |
| L2 | 07.02 | Warehouse Management | yes | cards/text |
| L3 | 07.02.01 | Warehouse Topography & Bins | yes | cards/text |
| L2 | 07.03 | Stock Transactions | yes | table/form/chart |
| L3 | 07.03.01 | Movement & Stock Postings | yes | table/form/chart |
| L2 | 07.04 | Stock Returns | yes | cards/text |
| L3 | 07.04.01 | Reverse Logistics & Inspections | yes | cards/text |
| L2 | 07.05 | Inventory Control | yes | table/form/chart |
| L3 | 07.05.01 | Stock Policies & Cycle Counting | yes | table/form/chart |
| L2 | 07.06 | Traceability | yes | cards/text |
| L3 | 07.06.01 | Lot & Serial Traceability | yes | cards/text |
| L2 | 07.07 | Inventory Valuation & Reporting | yes | table/form/chart |
| L3 | 07.07.01 | Valuation & Stock Ledgers | yes | table/form/chart |
| L1 | 08 | 08 — MANUFACTURING / PRODUCTION | yes | cards/text |
| L2 | 08.01 | Product & BOM Management | yes | table/form/chart |
| L3 | 08.01.01 | Bill of Materials & Routings | yes | table/form/chart |
| L2 | 08.02 | Production Planning | yes | cards/text |
| L3 | 08.02.01 | MPS, MRP & Capacity Planning | yes | cards/text |
| L2 | 08.03 | Production Orders | yes | cards/text |
| L3 | 08.03.01 | Work Orders & Material Staging | yes | cards/text |
| L2 | 08.04 | Work Centers | yes | cards/text |
| L3 | 08.04.01 | Machines & Labor Work Centers | yes | cards/text |
| L2 | 08.05 | Production Output | yes | cards/text |
| L3 | 08.05.01 | Completion, By-Products & Scrap | yes | cards/text |
| L2 | 08.06 | Production Costing | yes | cards/text |
| L3 | 08.06.01 | WIP Cost Absorption & Variances | yes | cards/text |
| L1 | 09 | 09 — HUMAN RESOURCES (HR) | yes | cards/text |
| L2 | 09.01 | Employee Management | yes | cards/text |
| L3 | 09.01.01 | Employee Master & Org Charts | yes | cards/text |
| L2 | 09.02 | Recruitment | yes | cards/text |
| L3 | 09.02.01 | Job Requisitions & ATS | yes | cards/text |
| L2 | 09.03 | Employee Onboarding | yes | cards/text |
| L3 | 09.03.01 | New Hire Provisioning & Induction | yes | cards/text |
| L2 | 09.04 | Attendance & Leave | yes | cards/text |
| L3 | 09.04.01 | Time, Attendance & Leave Rosters | yes | table/form/chart |
| L2 | 09.05 | Employee Benefits | yes | cards/text |
| L3 | 09.05.01 | Loans, Allowances & Insurance | yes | cards/text |
| L2 | 09.06 | Performance & Development | yes | cards/text |
| L3 | 09.06.01 | Appraisals & Training | yes | cards/text |
| L2 | 09.07 | Employee Lifecycle | yes | cards/text |
| L3 | 09.07.01 | Transfers, Promotions & Offboarding | yes | cards/text |
| L1 | 10 | 10 — PROJECT MANAGEMENT & JOB COSTING | yes | table/form/chart |
| L2 | 10.01 | Project Setup | yes | table/form/chart |
| L3 | 10.01.01 | Charters, Phases & WBS | yes | table/form/chart |
| L2 | 10.02 | Project Planning | yes | cards/text |
| L3 | 10.02.01 | Gantt Schedules, Budgets & Cash Projections | yes | cards/text |
| L2 | 10.03 | Project Costing | yes | table/form/chart |
| L3 | 10.03.01 | Cost Breakdown Structure (CBS) & Job Costing | yes | table/form/chart |
| L2 | 10.04 | Project Procurement | yes | table/form/chart |
| L3 | 10.04.01 | Site Requisitions & Subcontracts | yes | table/form/chart |
| L2 | 10.05 | Project Billing | yes | cards/text |
| L3 | 10.05.01 | Progress Invoicing & Milestones | yes | cards/text |
| L2 | 10.06 | Project Performance | yes | cards/text |
| L3 | 10.06.01 | Profitability, EVA & Progress | yes | cards/text |
| L1 | 11 | 11 — BUDGETING & FINANCIAL PLANNING | yes | table/form/chart |
| L2 | 11.01 | Budget Structure | yes | table/form/chart |
| L3 | 11.01.01 | Budget Models & Hierarchies | yes | table/form/chart |
| L2 | 11.02 | Operating Budget | yes | table/form/chart |
| L3 | 11.02.01 | Revenue & OPEX Planning | yes | table/form/chart |
| L2 | 11.03 | Capital & Cash Budget | yes | table/form/chart |
| L3 | 11.03.01 | CAPEX & Cash Flow Budgets | yes | table/form/chart |
| L2 | 11.04 | Budget Control | yes | cards/text |
| L3 | 11.04.01 | Spending Controls & Thresholds | yes | cards/text |
| L2 | 11.05 | Forecasting & Analysis | yes | table/form/chart |
| L3 | 11.05.01 | Rolling Forecasts & Scenarios | yes | table/form/chart |
| L1 | 12 | 12 — SUPPLY CHAIN MANAGEMENT (SCM) | yes | cards/text |
| L2 | 12.01 | Demand Planning | yes | cards/text |
| L3 | 12.01.01 | Demand Forecasting & Consensus | yes | cards/text |
| L2 | 12.02 | Supply Planning | yes | cards/text |
| L3 | 12.02.01 | Supply Allocation & Optimization | yes | cards/text |
| L2 | 12.03 | Material Planning | yes | table/form/chart |
| L3 | 12.03.01 | MRP & Replenishment Schedules | yes | table/form/chart |
| L2 | 12.04 | Logistics Management | yes | cards/text |
| L3 | 12.04.01 | Shipments & Fleet Logistics | yes | cards/text |
| L2 | 12.05 | Import & Export | yes | table/form/chart |
| L3 | 12.05.01 | Customs, Tariff & Trade Compliance | yes | table/form/chart |
| L2 | 12.06 | Distribution | yes | cards/text |
| L3 | 12.06.01 | Network Distribution & Hubs | yes | cards/text |
| L1 | 13 | 13 — ASSET MANAGEMENT | yes | cards/text |
| L2 | 13.01 | Asset Master | yes | cards/text |
| L3 | 13.01.01 | Fixed Asset Register & Classification | yes | cards/text |
| L2 | 13.02 | Asset Acquisition | yes | cards/text |
| L3 | 13.02.01 | Capitalization & CWIP | yes | cards/text |
| L2 | 13.03 | Asset Assignment & Transfer | yes | table/form/chart |
| L3 | 13.03.01 | Custodianship & Relocation | yes | table/form/chart |
| L2 | 13.04 | Asset Valuation | yes | table/form/chart |
| L3 | 13.04.01 | Depreciation & Impairment | yes | table/form/chart |
| L2 | 13.05 | Asset Maintenance | yes | cards/text |
| L3 | 13.05.01 | Preventive & Corrective Maintenance | yes | cards/text |
| L2 | 13.06 | Asset Disposal & Verification | yes | table/form/chart |
| L3 | 13.06.01 | Disposals, Physical Audit & Insurance | yes | table/form/chart |
| L1 | 14 | 14 — QUALITY MANAGEMENT (QMS) | yes | cards/text |
| L2 | 14.01 | Quality Standards | yes | cards/text |
| L3 | 14.01.01 | Standards & Technical Specifications | yes | cards/text |
| L2 | 14.02 | Quality Planning | yes | cards/text |
| L3 | 14.02.01 | Inspection Plans & Checklists | yes | cards/text |
| L2 | 14.03 | Inspection & Testing | yes | cards/text |
| L3 | 14.03.01 | Quality Testing & Certificate of Analysis | yes | cards/text |
| L2 | 14.04 | Non-Conformance | yes | cards/text |
| L3 | 14.04.01 | NCRs, Quarantine & Disposition | yes | cards/text |
| L2 | 14.05 | Corrective & Preventive Actions | yes | cards/text |
| L3 | 14.05.01 | CAPA & 8D Problem Solving | yes | cards/text |
| L2 | 14.06 | Quality Audit & Reporting | yes | cards/text |
| L3 | 14.06.01 | Quality Audits, Certificates & KPIs | yes | cards/text |
| L1 | 15 | 15 — CONSTRUCTION / CONTRACT MANAGEMENT | yes | cards/text |
| L2 | 15.01 | Contract Management | yes | cards/text |
| L3 | 15.01.01 | Prime Contracts & Subcontracts | yes | cards/text |
| L2 | 15.02 | BOQ Management | yes | table/form/chart |
| L3 | 15.02.01 | Bill of Quantities & Rate Analysis | yes | table/form/chart |
| L2 | 15.03 | Site & Work Management | yes | cards/text |
| L3 | 15.03.01 | Site Diary, Work Orders & Milestones | yes | cards/text |
| L2 | 15.04 | Progress & Billing | yes | cards/text |
| L3 | 15.04.01 | Measurement & Payment Certificates (IPC) | yes | cards/text |
| L2 | 15.05 | Contract Financial Management | yes | cards/text |
| L3 | 15.05.01 | Retention, Advances & Profitability | yes | cards/text |
| L2 | 15.06 | Bonds & Guarantees | yes | cards/text |
| L3 | 15.06.01 | Bank Guarantees & Bonds | yes | cards/text |
| L2 | 15.07 | Variations & Claims | yes | table/form/chart |
| L3 | 15.07.01 | Variation Orders & EOT Claims | yes | table/form/chart |
| L2 | 15.08 | Contract Closeout | yes | cards/text |
| L3 | 15.08.01 | Final Accounts & Retention Release | yes | cards/text |
| L1 | 16 | 16 — FINANCIAL ACCOUNTING & REPORTING | yes | table/form/chart |
| L2 | 16.01 | General Ledger | yes | table/form/chart |
| L3 | 16.01.01 | Chart of Accounts & Journals | yes | table/form/chart |
| L2 | 16.02 | Accounts Payable | yes | cards/text |
| L3 | 16.02.01 | Supplier Invoices & AP Sub-ledger | yes | cards/text |
| L2 | 16.03 | Accounts Receivable | yes | cards/text |
| L3 | 16.03.01 | Customer Invoices & AR Aging | yes | cards/text |
| L2 | 16.04 | Cash & Bank Accounting | yes | cards/text |
| L3 | 16.04.01 | Treasury & Bank Ledgers | yes | cards/text |
| L2 | 16.05 | Fixed Assets Accounting | yes | cards/text |
| L3 | 16.05.01 | Asset Sub-ledger & Depreciation Postings | yes | cards/text |
| L2 | 16.06 | Period-End Accounting | yes | table/form/chart |
| L3 | 16.06.01 | Closing & Adjustments | yes | table/form/chart |
| L2 | 16.07 | Cost Accounting | yes | cards/text |
| L3 | 16.07.01 | Cost & Profit Centers | yes | cards/text |
| L2 | 16.08 | Tax & VAT Accounting | yes | cards/text |
| L3 | 16.08.01 | VAT & Statutory Tax Returns | yes | cards/text |
| L2 | 16.09 | Intercompany & Foreign Currency | yes | table/form/chart |
| L3 | 16.09.01 | Intercompany & FX Revaluations | yes | table/form/chart |
| L2 | 16.10 | Financial Statements | yes | table/form/chart |
| L3 | 16.10.01 | Statutory Financial Statements | yes | table/form/chart |
| L1 | 17 | 17 — COMPLIANCE, RISK & AUDIT | yes | table/form/chart |
| L2 | 17.01 | Regulatory Compliance | yes | table/form/chart |
| L3 | 17.01.01 | Statutory Mandates & Calendar | yes | table/form/chart |
| L2 | 17.02 | Tax Compliance | yes | table/form/chart |
| L3 | 17.02.01 | Tax Returns & Statutory Filings | yes | table/form/chart |
| L2 | 17.03 | Internal Controls | yes | table/form/chart |
| L3 | 17.03.01 | COSO Control Testing & SoD | yes | table/form/chart |
| L2 | 17.04 | Risk Management | yes | table/form/chart |
| L3 | 17.04.01 | Enterprise Risk Matrix & Mitigation | yes | table/form/chart |
| L2 | 17.05 | Internal Audit | yes | cards/text |
| L3 | 17.05.01 | Audit Programs, Workpapers & Findings | yes | cards/text |
| L2 | 17.06 | External Audit | yes | table/form/chart |
| L3 | 17.06.01 | PBC Requests, Evidence & Responses | yes | table/form/chart |
| L2 | 17.07 | Corrective Actions | yes | cards/text |
| L3 | 17.07.01 | Remediation Plans & Closure | yes | cards/text |
| L2 | 17.08 | Fraud & Compliance Monitoring | yes | cards/text |
| L3 | 17.08.01 | Fraud Detection & Exception Monitoring | yes | cards/text |


---

# 05 — Main Architecture Audit

Audit date: 2026-12-14.

## 1. What was audited against

No approved master-architecture document was found (report 02, section 1). The architecture was therefore compared with (a) what the repository declares for itself (`CLAUDE.md`, `docs/DEVELOPMENT_PLAN.md`, `docs/adr/0001-backend-stack.md`) and (b) the requirement areas in the audit brief. Both documents were written during development; neither is an owner-approved specification, and plan section 16 lists the key decisions as still open.

## 2. The architecture as built (verified)

| Layer | What exists |
| --- | --- |
| Web application | React 19, TypeScript, Vite 6, Tailwind 4 single-page app; 153,105 lines in `src/`, 17 module folders. Hand-rolled History-API router (`routeUrl.ts`), lazy module registry (`moduleRegistry.ts`), error boundary, theme/locale providers, shared components (table, modal, form fields, toasts), accessibility hosts (dialog focus, heading outline). |
| State | One React-context store per module (`services/<module>Store.tsx`), seeded from fictional data; no shared store, no server cache. Nine modules also persist to `localStorage`. |
| Data access | `repository` seam with `mock` and `http` implementations: **Finance only**; default `mock`. |
| API | `apps/api` (Fastify 5, zod 4, Drizzle, PostgreSQL 16): 7 routes (`/healthz`, `/openapi.json`, `/v1/me`, `/v1/companies` ×3, `/v1/audit-log`), OIDC token verification, idempotency keys, cursor pagination, problem+json errors, OpenAPI generated from route definitions. |
| Shared domain | `packages/domain`: exact decimal comparison, approval/segregation-of-duties policy, document numbering. |
| Database | 10 tables (tenants, users, companies, memberships, currencies, fiscal_periods, number_series, audit_log, idempotency_keys, attachments); append-only audit trigger; 13 seeded currencies; Demo Holding seed. |
| Delivery | GitHub Actions: web job (typecheck, tests, build, bundle budget, Playwright) and API job (typecheck, tests on embedded database and PostgreSQL 16, bundle). Vercel deploys the web app **but is currently failing** (report 11). |

## 3. Alignment with the plan's recommended stack (plan section 4.1)

| Plan | Actual | Alignment |
| --- | --- | --- |
| React 19 + Vite + Tailwind | Same | Aligned |
| React Router | Hand-rolled router (decided in A1) | **Deviation**, works, more code to own |
| react-hook-form + zod | Custom `FormField` kit; zod only in the API | **Deviation**; plan item A5 is ticked but narrower |
| TanStack Query | Not adopted (no server state yet) | Deferred |
| Fastify or NestJS | Fastify | Aligned |
| PostgreSQL 16 | PostgreSQL 16 (CI) + embedded PGlite for tests/dev | Aligned |
| Drizzle or Prisma | Drizzle | Aligned |
| Managed OIDC provider | Generic OIDC verification, provider undecided | Aligned in design; not connected to the web app |
| S3-compatible object storage | `attachments` table only | Not built |
| Postgres-backed queue/worker | Not built | Not built |
| Web on Vercel, API/workers on a container host | Web on Vercel (failing); API bundle builds, not hosted | Partial |
| Sentry/logs/OpenTelemetry | Request logs only | Not built |
| Monorepo `apps/web`, `apps/api`, `packages/*` | `apps/api` and `packages/domain` exist; web still at the root | Deliberate, documented deviation |

## 4. Requirement areas from the audit brief

| Area | Status | Evidence |
| --- | --- | --- |
| Frontend architecture | **Implemented** | Registry, lazy modules, startup JS 146.9 KB gzip (budget 200), 795/795 routes load |
| Backend architecture | Partial | API foundation only (2 resources) |
| API architecture | Partial | Conventions in place (errors, paging, idempotency, OpenAPI); 7 routes |
| Application shell | Implemented | Sidebar, top bar, breadcrumbs, search, error handling |
| Module boundaries | Implemented (to a fault) | 0 cross-module imports in 243 files: modules are isolated, which also means unconnected |
| Shared services | Partial | UI helpers only; no shared master data, notification or workflow service |
| Common components | Implemented | Table, modal, form fields, feedback, brand |
| Routing | Implemented | URL ↔ route round-trip for all 795 items |
| State management | Per-module contexts | Works for a prototype; no cache/sync layer for server data |
| Background processing | Missing | No worker, no queue |
| Event handling | Missing | No event bus or outbox |
| Error handling | Implemented in the shell; one verified crash (HR) | Report 12 F-007 |
| Centralised master data | Missing | Each store holds its own customers/suppliers/items |
| Company and branch structure | Partial | Tables and API for companies; UI selector feeds the dashboard only (F-011) |
| Multi-company | Missing in practice | No module is company-scoped |
| Multi-currency | Partial | Currency table, 3-decimal OMR formatting, per-currency decimals; Finance trusts caller-supplied base amounts (F-005) |
| Financial period architecture | Partial | Period flags in Finance/SM UI and a `fiscal_periods` table; not enforced when posting (F-004) |
| Inter-module communication | Missing | Report 06 |
| Shared workflows | Missing | Per-module engines only (F-012) |
| Centralised notifications | Missing | Static list in the shell |
| Centralised permissions | Partial | Policy library tested; not enforced anywhere in the web app |
| Common reporting architecture | Partial | BI module has its own engine and mock sources |
| Database design / relations / integrity | Sound for what exists | FKs, unique indexes, check constraints, numeric(18,3) money, triggers |
| Transaction consistency | Implemented in the API | Audit rows share the change's transaction; numbering rolls back with it; tested on PostgreSQL 16 |
| Migration strategy | Implemented (API) | Versioned SQL migrations applied by one migrator |
| Backup and recovery | Missing | Plan B10 not started |
| Data retention | Missing | No policy; idempotency keys never expire (F-028) |
| Audit history | Partial | Server audit for companies only (F-013) |
| Data isolation | Partial | Tenant filters in API queries; no RLS or cross-tenant tests (F-015) |

## 5. Scalability and maintainability

- **Module independence:** strong (zero coupling) but achieved by not integrating.
- **Reuse:** shared table/modal/form and money helpers are widely used (the money helper is imported by 94 files); seed data and workflow logic are duplicated across modules.
- **Size and debt:** 10 files exceed 1,900 lines (systemManagementStore 2,974; initialData.ts 2,690; hrStore 2,487; CompanySetupManagementView 2,484); 16 of 17 stores embed their seed data; every app chunk is inside the 80 KB gzip budget (largest 56.2 KB).
- **Performance:** startup 146.9 KB gzip; the biggest module chunk is 56.2 KB gzip (Banking), the charts vendor chunk 120.1 KB. No bottleneck measured; no load testing exists.
- **Extensibility:** adding a module is one registry entry; adding an API route is one `defineRoute` plus registration, with the OpenAPI document generated automatically. Both patterns are tested.
- **Dependency management:** locked with bun for CI, but production installs with npm without a lockfile (F-009).

## 6. Weaknesses that could cause major problems later

1. **Mock-first stores hold business rules in the browser** (F-003, F-012): rules must be re-implemented server-side; the plan's repository seam helps only if each store is split into "data access" and "rules" first (done for Finance data only).
2. **No integration layer** (F-006): without an event/posting layer, each module wave will invent its own way to post to Finance.
3. **Deployment pipeline** (F-001, F-009): currently broken and not equal to what CI tests.
4. **Authorisation design**: policy is sound but the implicit tenant-admin role is too broad (F-031).

## 7. What not to replace

The shell, registry, shared components, accessibility and performance work, the API conventions, the tested domain policy and the migration approach are sound; no rewrite is recommended. Extend them (report 13).


---

# 06 — Module Integration Audit

Audit date: 2026-12-14.

## 1. Method and headline result

A resolver walked all 243 TypeScript files under `src/modules`, resolved every relative and `@/` import, and recorded any import that crosses from one module folder into another (command C-17, report 15). Result: **0 cross-module edges.** In addition: no store reads another module's store (searched for each store hook outside its module), no module imports another module's data, the only HTTP-capable code is the Finance repository seam (default `mock`), and the backend (`apps/api`) is not called by any module.

A navigation link between modules is **not** counted as integration, as required by the brief.

## 2. Integration matrix

For every flow: the required business event, what exists, and the status. "Intra-module" means the flow exists inside one module's UI and in-memory store only.

| # | Source → Destination | Required business event / data flow | Actual implementation | Test evidence | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Procurement → Inventory | Goods receipt increases stock | GRN screen updates Procurement's own data only | None | **Not implemented** |
| 2 | Procurement → Accounts Payable (Finance) | Approved/matched supplier invoice posts to AP and GL | Finance has `postSupplierInvoiceToGL` for invoices created inside Finance; Procurement does not call it | None | **Not implemented** (intra-module in Finance) |
| 3 | Sales → Inventory | Delivery issues stock, reserves stock for orders | Delivery notes inside Sales only | None | **Not implemented** |
| 4 | Sales → Accounts Receivable (Finance) | Invoice creates a receivable and revenue posting | Sales AR invoices stored in Sales; Finance has separate customer invoices | None | **Not implemented** |
| 5 | Banking → Financial Accounting | Bank movements and payments post to the GL; reconciliation against GL | Banking has its own accounts/transactions; Finance has separate `bankAccounts` | None | **Not implemented** (two unrelated bank datasets) |
| 6 | HR → Payroll → Finance | Payroll run posts salary, WPS, EOSB accruals | HR screens only; no payroll posting | None | **Not implemented** |
| 7 | Projects → Job costing → Finance | Project costs and billing post to GL and AR | Project costs held in Projects | None | **Not implemented** |
| 8 | Assets → Finance | Acquisition, depreciation, disposal post to GL | Assets keeps its own register; Finance keeps a separate fixed-asset list with its own `runDepreciationPosting` | None | **Not implemented** (duplicate data) |
| 9 | Budgeting → Financial reporting | Actuals vs budget; commitment control | Budgeting uses its own figures | None | **Not implemented** |
| 10 | Manufacturing → Inventory | Material issue, finished-goods receipt, WIP | Work orders update Manufacturing state only | None | **Not implemented** |
| 11 | SCM → Procurement | Demand and supply plans create requisitions/POs | Separate datasets | None | **Not implemented** |
| 12 | Construction → Project costing / Finance | IPC, variations and costs flow to Projects and AR | Construction data only | None | **Not implemented** |
| 13 | Compliance → Audit sources | SoD and controls evaluated on real roles and postings | Compliance uses sample data | None | **Not implemented** |
| 14 | Business Intelligence ← all modules | Reports read from source modules | `mockDataProviders` inside BI | None | **Not implemented** |
| 15 | System Management → all modules | Company, users, roles, periods, numbering apply everywhere | Company/branch selector feeds the dashboard only; no module reads SM data | None | **Not implemented** |

**Counts:** 15 integration flows required by the brief; implemented 0; partially implemented 0; not implemented 15.

## 3. Why the matrix is all "not implemented"

The architecture deliberately kept each module's store independent (`CLAUDE.md`: "there is no shared global store"), and the plan schedules integration into the Phase C waves, after the backend exists (F-006). The audit therefore reports the status as it is, not as a defect of intent.

## 4. Duplicated master data (consequence)

The same business objects exist several times with no link: bank accounts (Banking vs Finance), fixed assets (Assets vs Finance), customers (Sales vs Finance receivables), suppliers (Procurement vs Finance payables), projects (Projects vs Construction), employees (HR vs Administration). Introducing the shared master data from System Management is a prerequisite to any integration (roadmap T-13 and T-26).

## 5. How to verify later

Each flow becomes a test in a new `integration/` suite that posts the source document through the API and asserts the destination state in one transaction (for example, a goods receipt creates one stock movement and one balanced accrual voucher, and rolls back both on failure). Roadmap tasks T-16 to T-26 define the order.


---

# 07 — Financial Integrity Audit

Audit date: 2026-12-14. Scope: the Finance module (`src/modules/finance`), the Phase B API (`apps/api`, `packages/domain`), and the money-handling rules every other module relies on.

## 1. Method

1. Read the Finance store logic (`financeStore.tsx`: `addJournalEntry` line 140, `postJournalEntry` 156, `postSupplierInvoiceToGL` 227, `runDepreciationPosting` 347, `lockFiscalPeriod` 415) and the repository seam.
2. Ran six behavioural probes against the **unmodified** store in a jsdom test harness (a temporary probe file, removed afterwards; no repository file was changed). Each probe states the input, the expected behaviour of a real ledger and the observed result (command C-11, report 15).
3. Ran the existing finance tests (`financePosting`, `financialStatements`, `financeRepository`) and the API/domain suites, which cover the controls that do exist.

No production data exists; all figures are fictional seed values.

## 2. Control assessment

| # | Control required by the brief | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Debit = credit enforced when a journal is saved/posted | **Fails** | Probe P1: Dr 1,000.000 / Cr 400.000 voucher accepted and posted; trial balance out of sync by 600.000 |
| 2 | Posting blocked in closed/locked periods | **Fails** | Probe P2: posting into a HARD_CLOSED 2026-01 period accepted (+500) |
| 3 | Period locking changes behaviour | Partial | `lockFiscalPeriod` only flips period flags; nothing reads them when posting |
| 4 | Parent/summary accounts roll up from children | **Fails** | Probe P3: leaf 1011 +700 left parent 1010 unchanged |
| 5 | Base-currency amount derived from rate | **Fails** | Probe P4: caller-supplied base amount 99,999 used where rate × amount = 38.5 |
| 6 | Negative / zero-value lines rejected | **Fails** | Probe P5: negative debit and credit lines accepted |
| 7 | Reversal instead of edit/delete | **Missing** | Probe P6: the store exposes 15 actions; none reverses a posted voucher |
| 8 | Sequential, gapless document numbers | Partial | API `allocateNumber` is gapless and rolls back with the transaction (tested); the web store uses client-side counters |
| 9 | Audit trail of who posted what and when | Partial | API: append-only `audit_log` with DB triggers, written in the same transaction (tested). Finance web store: no audit trail |
| 10 | Segregation of duties (maker ≠ checker) | Partial | `packages/domain` `decideApproval` enforces it and is unit-tested; Finance does not call it |
| 11 | Financial statements computed from the ledger | **Implemented** | `financialStatements.test.ts`: seed trial balance balances; statements derive from ledger lines |
| 12 | Single posting under React StrictMode | **Implemented** | `financePosting.test.tsx`, `pureUpdaters.test.ts` (fixed in plan A-phase) |
| 13 | Exact decimal arithmetic for money | Partial | API/domain use decimal strings and `compareDecimal` (tested); the web app uses JavaScript numbers with rounding at display |
| 14 | Money display: OMR 3 decimals | **Implemented** | `money.ts`, enforced by `moneyFormatting.test.ts` |
| 15 | Multi-currency revaluation | Not verified | Rate table exists (`updateCurrencyRate`); no revaluation posting found |
| 16 | VAT calculation and return | Not verified | VAT fields appear in AP/AR/reporting views; no test asserts a VAT amount, the 5% Oman rate, or a return total |
| 17 | AP/AR sub-ledger ↔ GL reconciliation | Not verified | `postSupplierInvoiceToGL` exists; no test proves sub-ledger equals control account |
| 18 | Bank reconciliation | Not verified | UI present; no test of matching or difference |
| 19 | Depreciation posting | Partial | `runDepreciationPosting` posts through the store; correctness and idempotency per period not tested |
| 20 | Year-end close | Partial | Close entries are built from computed totals (lines ~502–504); no guard against re-running or against unposted vouchers |
| 21 | Intercompany eliminations | Not verified | UI present; no consolidation logic tested |

**Counts (21 controls):** Implemented 3 (#11, #12, #14); Partial 7 (#3, #8, #9, #10, #13, #19, #20); Fails 5 (#1, #2, #4, #5, #6); Missing 1 (#7); Not verified 5 (#15, #16, #17, #18, #21). Total 3 + 7 + 5 + 1 + 5 = 21.

## 3. Probe results (verbatim summary)

| Probe | Input | Expected | Observed |
| --- | --- | --- | --- |
| P1 | Journal Dr 1,000.000 / Cr 400.000, then post | Rejected: not balanced | Saved and posted; trial balance difference 600.000 |
| P2 | Post a voucher dated in a HARD_CLOSED period | Rejected: period closed | Posted; account balance +500 |
| P3 | Post +700 to leaf account 1011 | Parent 1010 shows +700 | Parent unchanged |
| P4 | Line in foreign currency with rate giving 38.5 base, caller passes 99,999 | Base derived = 38.5 | 99,999 used |
| P5 | Line with negative debit / credit | Rejected | Accepted |
| P6 | List store actions for a reversal | A reverse/void action | 15 actions, none reverses |

Why this passed CI: tests assert the happy path and the seed balances; none posts an invalid entry, so the defects were never exercised (F-004, F-005).

## 4. What is sound

- The seed ledger balances and the statements are computed rather than typed (tested).
- State updaters are pure; a voucher posts once even under StrictMode (tested).
- The API foundation has the right shape: money as decimal strings, `numeric(18,3)`, audit rows in the same transaction, append-only trigger, gapless numbering with rollback, idempotency keys, approval/SoD policy library (44 API + 10 domain tests pass, including on PostgreSQL 16 in CI).

## 5. Risk statement

If the current Finance store were used for real books, an unbalanced entry, a posting into a closed period, an inconsistent base amount or a negative line would be silently accepted and stored only in the browser. The module is a demonstration of screens, not a ledger. This is why F-004 and F-005 are P0/P1 and why roadmap tasks T-02 (validation in the current store), T-16 (ledger on the database) and T-27 (VAT, AP, AR, bank and FX tests) come before any other module is integrated.

## 6. Tests the audit recommends (not written, audit-only)

Balanced-entry rejection; closed-period rejection; reversal creates an equal-and-opposite voucher and leaves the original; base amount derived and rounded to currency scale; roll-up equals sum of children; sub-ledger equals control account; VAT 5% on a taxable and a zero-rated line; depreciation run twice posts once; year-end close is idempotent.


---

# 08 — AI Architecture Audit

Audit date: 2026-12-14.

## 1. Headline

**No AI or model call exists anywhere in the product.** Every AI experience is a user-interface shell that matches keywords and returns canned text after a timer. Under the audit rules, these are classified **UI-only**, not working or partial AI.

## 2. Evidence

| Check | Result | Method |
| --- | --- | --- |
| Import of an AI SDK | `@google/genai` is listed in `package.json` dependencies but imported by **0 files** in `src`, `apps`, `packages` | Search for `@google/genai`, `GoogleGenAI`, `generativelanguage` (C-12) |
| Outbound model request | None. Only Finance uses `fetchJson`, and only to the (undeployed) API | Import/usage scan |
| Server-side AI route | None; the API has 7 routes, none AI-related | `apps/api` route list |
| API key handling | No key in source or bundle; `.env*` ignored except `.env.example`; `metadata.json` declares `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API` (an AI Studio capability flag), which nothing uses | File scan |
| Prompt, context or retrieval layer | None | Search |
| Cost, quota, logging, evaluation | None | Search |

## 3. The AI experiences, individually

| Experience | File | Behaviour observed in source | Classification |
| --- | --- | --- | --- |
| AI Command Center (route `/ai`) | `src/components/pages/AICommandCenterView.tsx` | Static dashboards and a chat box that answers by keyword `includes()` with preset text after `setTimeout` | UI-only |
| Quality AI Copilot | `quality/components/ai/QualityAICopilotModal.tsx` | Keyword match, canned reply; label "Gemini QMS Core" (line 92) | UI-only; label implies a model that is not called |
| SCM AI Assistant | `scm/components/ai/ScmAIAssistantModal.tsx` | Same pattern | UI-only |
| Assets AI Assistant | `assets/components/ai/AssetAIAssistantModal.tsx` | Same pattern | UI-only |
| Budget AI Assistant | `budgeting/components/ai/BudgetAIAssistantModal.tsx` | Same pattern; label "Gemini Flash 2.5" (line 100) | UI-only; misleading label |
| Construction AI Copilot | `construction/components/ai/ConstructionAICopilotModal.tsx` | Same pattern | UI-only |
| BI Explainability modal | `business-intelligence/components/common/ExplainabilityModal.tsx` | Static explanation text | UI-only |
| Compliance "AI Fraud Anomaly" / Benford's Law | Compliance module views | Digit-frequency computed from sample numbers on the client; this is a statistical calculation, not AI | Classified as analytics; computation not validated against a reference |
| Other module "AI" mentions in navigation labels | `src/navigation/data/modules_*.ts` | Navigation text only | Planned |

**Four-way classification of AI capability:** Working AI 0; Partially working AI 0; UI-only 7 experiences (6 assistants/copilots plus the BI explainability modal); Planned only: remaining AI-named navigation entries.

## 4. Control questions from the brief

| Question | Finding |
| --- | --- |
| Are real model calls made? | No |
| Is AI called from the browser with a key? | No key exists; also no call exists. Plan correctly requires a server-side route |
| Is AI output grounded in ERP data? | No retrieval or data access; replies are static |
| Are AI actions permission-checked and audited? | Not applicable (no actions); no framework exists for it |
| Is sensitive data prevented from leaving the system? | Not applicable; no redaction or data-minimisation layer designed |
| Can AI post or change financial records? | No (cannot); the future design must forbid autonomous posting and require human approval |
| Are users told the output is simulated? | Partly. The assistants are not marked as demo; two name a specific model, which is inaccurate (F-008) |
| Evaluation, cost and rate controls | None |

## 5. Risks

1. **Misrepresentation:** labels "Gemini QMS Core" and "Gemini Flash 2.5" and the `majorCapabilities` flag suggest a working integration. A demo audience or buyer could be misled (F-008, P1).
2. **Future data exposure:** when real calls are added, tenant data could leave the system without a policy. A design is required before the first call (roadmap T-28); the misleading labels are removed first (T-05).
3. **Unused dependency:** `@google/genai` drags protobufjs/ws advisories into `bun audit` (F-018) while providing no function.

## 6. What a valid first AI slice needs (for planning only)

A server-side route in `apps/api` (key from the environment, never the client); tenant-scoped, permission-checked context building; redaction rules; per-tenant rate and cost limits; request/response logging to `audit_log`; an evaluation set per use case; a visible "AI-generated, needs review" marker; no write access except through the normal approval workflow.


---

# 09 — Security and Enterprise Readiness Audit

Audit date: 2026-12-14. Method: source review, dependency audit (`bun audit`), header and asset check against production (curl, read-only), review of the API session/policy code. **No penetration testing and no exploitation was performed.** No credentials were read or printed.

## 1. Summary

The product has no sign-in, no authorisation and no server-side data for 16 of 17 modules; every user sees everything and all data lives in the browser. The Phase B API has a sound security design (OIDC verification, database-driven authorisation, append-only audit, tenant filters) but is not connected to the web application and not deployed. Overall: **not enterprise-ready.**

## 2. Control table

| # | Control | Status | Evidence |
| --- | --- | --- | --- |
| 1 | User authentication in the web app | **Missing** | No login, no session; persona switcher in the top bar ("Switch Executive Role (Simulate Persona)") is cosmetic (F-002) |
| 2 | Authentication on the API | Implemented (API only) | OIDC token verification with `jose`; dev token only when `AUTH_DEV_SECRET` is set; config refuses dev secrets in production; 44 API tests pass |
| 3 | Role/permission enforcement in the UI | **Missing** | `requiredPermissions` appears in navigation data but is never read |
| 4 | Authorisation decided from database state | Implemented (API) | `session.ts` loads memberships from the database, not token claims; `decideApproval`/`can` in `@artify/domain` |
| 5 | Least privilege | **Weak** | Tenant administrators receive an implicit `admin` role with every permission including POST, REVERSE, DELETE (`session.ts:72`, `policy.ts:11`) (F-031) |
| 6 | Segregation of duties | Partial | Library enforces maker ≠ approver and is unit-tested; not wired to any workflow; web approvals are client-side (F-012) |
| 7 | Tenant / company isolation | Partial | API queries filter by tenant; no row-level security; no cross-tenant tests (F-015); web: none |
| 8 | Audit trail | Partial | API append-only `audit_log` with database triggers, in-transaction, tested; covers companies only. 16 modules: none (F-013) |
| 9 | Input validation | Implemented (API) | zod schemas on every route, generated OpenAPI |
| 10 | Output encoding / XSS | Good | React escaping; no `dangerouslySetInnerHTML` found |
| 11 | Dynamic code execution | Low risk | `new Function` in `reportExecutionEngine.ts:211`, input restricted by a digit/operator whitelist (F-026) |
| 12 | Security response headers | **Missing** | Production sends only HSTS: no CSP, X-Frame-Options/frame-ancestors, X-Content-Type-Options, Referrer-Policy (F-016). `vercel.json` has only a rewrite |
| 13 | CORS and headers on the API | Implemented | `@fastify/helmet`, default-deny CORS |
| 14 | Rate limiting / abuse control | **Missing** | None on the API; `trustProxy: true` unconditional, so client IP can be spoofed behind an untrusted path (F-017) |
| 15 | Secrets management | Good in repo, unverified in production | No secrets committed; `.env*` ignored; Authorization redacted in API logs; real secret store and rotation not verified |
| 16 | Dependency security | **15 known advisories** | `bun audit` (C-14): 2 critical, 3 high, 8 moderate, 2 low — vitest/tinypool (dev), vite, source-map-js, launch-editor, `@google/genai` → protobufjs/ws (F-018). Production build uses unlocked `npm install`, so versions drift (F-009) |
| 17 | Sensitive data in the browser | **Risk** | 9 modules write HR, banking, customer and similar sample records to `localStorage` (67 `artify_*`/`ARTIFY_ERP_*` key families), unencrypted, unversioned (F-025). Data is fictional today; this would be unacceptable with real data |
| 18 | Error information leakage | Minor | The error panel prints `error.message` to the user; API returns problem+json without stack traces |
| 19 | Session management, MFA, SSO | **Missing** | None in the web app |
| 20 | Data protection (encryption at rest, backup, retention) | **Missing** | No database in production; no retention policy; idempotency keys never expire (F-028) |
| 21 | Logging and monitoring | **Missing** | Request logs only; no alerting, error tracking or log shipping (F-019) |
| 22 | Secure SDLC | Partial | CI runs typecheck, tests, build, budget, accessibility checks; no SAST, secret scanning or dependency review in CI |
| 23 | Privacy / data-residency (Oman) | Not addressed | Hosting region undecided (plan section 16) |
| 24 | Penetration test, threat model | Not done | Out of audit scope; recommended before go-live |

## 3. Who can see what today

- **Web app:** every visitor sees all 17 modules and all records. The persona switcher and company selector do not restrict anything. Administrators, finance staff and auditors are indistinguishable.
- **API (when deployed):** a tenant administrator sees all companies in the tenant and the full audit log, and receives all permissions implicitly (F-031). A member sees only companies they belong to. This is correct for companies, but untested across tenants.

## 4. Audit-forbidden checks, recorded as limitations

No live scanning of the production host beyond reading response headers and static assets; no authenticated testing (no accounts exist); environment variables, access controls and DNS of the Vercel project were not inspected (read-only deployment listing only).

## 5. Priority actions (see report 13)

1. Web sign-in with OIDC and a typed API client (T-07); enforce `requiredPermissions` at route level and in the API.
2. Replace implicit admin with explicit role assignments (F-031; T-09).
3. Add security headers incl. CSP via `vercel.json` (F-016; T-04).
4. Rate limiting and a correct `trustProxy` setting (F-017; T-10).
5. Bring dependencies to patched versions and add `bun audit` to CI (F-018; T-05).
6. Row-level security and cross-tenant tests (F-015; T-09). Authorised penetration test before go-live (T-32).


---

# 10 — Testing and Quality Audit

Audit date: 2026-12-14. Every command below was run on commit `8debb6d` (HEAD, pushed) during this audit; results are recorded in report 15 (C-05, C-15, C-16).

## 1. Test inventory

| Layer | Location | Files | Notes |
| --- | --- | --- | --- |
| Web unit and component | `src/test/` (Vitest, jsdom, Testing Library) | 18 | 95 test runs (parameterised cases expand); smoke test renders every module runner and clicks every `NN.NN` tab |
| API integration | `apps/api/src/*.test.ts`, `src/db/db.test.ts` | 3 | 44 tests; whole API on in-memory PostgreSQL; CI repeats on PostgreSQL 16 |
| Domain library | `packages/domain/src/domain.test.ts` | 1 | 10 tests (decimal maths, approval/SoD policy, numbering) |
| End-to-end | `e2e/` (Playwright, Chromium, production build) | 5 spec files | 23 cases: 11 run, 12 skipped (visual baselines never generated) |
| Static checks | `tsc --noEmit` (web, API/domain), bundle budget (`npm run size`) | — | Enforced in CI |
| Accessibility | `a11y.test.tsx` (dialog/menu keyboard) and `e2e/accessibility.spec.ts` (axe, both themes) | 2 | No critical/serious findings in the tested pages |

Not present: load/performance tests, security tests, contract tests against the OpenAPI document, mutation tests, coverage measurement, data-migration tests beyond the baseline, backup/restore tests, cross-tenant tests.

## 2. Execution results (this audit)

| Command | Result |
| --- | --- |
| `npm run lint` | Pass |
| `npm test` | 18 files, 95 tests passed |
| `npm run lint:api` | Pass |
| `npm run test:api` | API 44/44, domain 10/10 passed |
| `npm run build` | Success |
| `npm run size` | Pass: initial JS 146.9 KB gzip (budget 200); largest app chunk 56.2 KB (budget 80) |
| `npm run e2e` | 11 passed, 12 skipped |
| GitHub Actions on `8debb6d` | Both jobs green (web; API incl. PostgreSQL 16) |
| Real-PostgreSQL run in this session | **Not run locally** (starting a throwaway server was declined by the sandbox); evidence is the CI job |

Passing builds and tests are **not** treated as production readiness (audit rule).

## 3. Coverage assessment

| Area | Tested? | Evidence / gap |
| --- | --- | --- |
| Routing and deep links (795 routes) | Yes | `routeUrl.test.ts`, `appRouting.test.tsx`, e2e navigation; audit crawl confirmed 795/795 load |
| Every module opens without crash | Yes | e2e "every module opens"; smoke test |
| Every tab inside every area | Smoke test clicks `NN.NN` tabs only | The audit's own sweep (C-09, 430 tabs) found HR Employee Lifecycle crashing on two tabs; **CI is green with this defect** (F-007, F-020) |
| Finance statements | Yes (10 tests) | Seed ledger balances and statements derive from it |
| Finance business rules | **No** | Balanced entry, closed period, reversal, base amount, roll-up all untested; audit probes failed (report 07) |
| Other 15 modules' business logic | **No** | Only render/open checks; no assertion of a calculation, workflow transition or permission outcome |
| Permissions / SoD in the UI | **No** | Not enforced, so not testable |
| Approval policy (library) | Yes | `domain.test.ts` |
| API: companies, audit, auth, idempotency, pagination, errors | Yes | 44 tests |
| API: cross-tenant isolation | **No** | F-015 |
| API: concurrency (numbering under parallel posts) | Partial | Gapless numbering and rollback tested; no parallel stress |
| Integration between modules | **None exist** | Report 06 |
| Security tests | None | No headers, rate-limit or injection tests |
| Visual regression | Skipped | Baselines require the "Update screenshots" workflow, never run |
| Performance under load | None | Budget covers bundle size only |
| Localisation | Shell only | `i18n.test.tsx` checks key parity (Arabic has every English key) and RTL switch |

## 4. Test quality findings

1. **Smoke ≠ behaviour.** The largest group of tests proves screens render, not that they compute correctly. 99% of routes load, yet 0 of 525 transaction-level items are verified end to end (report 04).
2. **Known defects pass CI.** HR crash (F-007) and the Finance control failures (F-004, F-005) are invisible to the suite (F-020).
3. **Positive controls exist and are valuable:** pure-updater guard (`pureUpdaters.test.ts`), money-format guard (`moneyFormatting.test.ts`), icon-name guard (`navIcons.test.ts`), module-runner coverage (`appRouting.test.tsx`).
4. **Skipped suite hides drift:** 12 visual tests are skipped; a visual regression would not be detected.
5. **Dev dependency advisories** (vitest/tinypool, vite) sit in the test toolchain (F-018).

## 5. Recommended test additions (audit-only, not written)

Per-module behaviour tests for each business rule listed in report 07; a tab-sweep test that clicks every inner tab of every area (the audit's script is a ready model); permission tests once enforcement exists; cross-tenant API tests; contract test between `/openapi.json` and the web client; one integration test per flow in report 06; visual baselines through the workflow; `bun audit` and secret scanning in CI; a restore drill before go-live. Roadmap T-29 carries these.


---

# 11 — Production Deployment Audit

Audit date: 2026-12-14. Method: read-only Vercel MCP queries (project, deployment list, build events), HTTP requests to https://erp.artifysols.com (headers and static assets), and a Playwright crawl of 141 production routes. No configuration, environment variable or secret was read, changed or printed. No deployment, promotion or rollback was triggered.

## 1. Result

**The production web site is up but frozen on an older version. The two newest deployments failed to build.** Production serves commit `a80940c`; the Phase B commits `8ae74ef` and `8debb6d` both ended in ERROR. There is no production API, database, authentication, monitoring or backup. **Not production-ready.**

## 2. Deployments (Vercel project `afe`, target production, newest first)

| Created (UTC) | Commit | State | Notes |
| --- | --- | --- | --- |
| 2026-12-14 02:39 | `8debb6d` fix(api): handle dropped PostgreSQL connections | **ERROR** | Build failed at install (see section 3) |
| 2026-12-14 02:20 | `8ae74ef` feat: Phase B foundation | **ERROR** | Same failure; introduced the workspace dependency |
| 2026-12-14 01:56 | `a80940c` fix: resolve remaining A12 issues | **READY** (live) | Current production |
| 2026-12-14 01:40 | `129f8fe` backlog clean-up (A12) | READY | Rollback candidate |
| 2026-12-13 18:30 | `e0d23b8` OMR formatting | READY | |
| 2026-12-13 18:27 | `3042334` Playwright suite | READY | |
| 2026-12-13 16:36 | `0e905d6` URL routing and registry | READY | |
| 2026-12-13 14:19 | `eefe835` CI workflow | READY | |

The state was re-queried at the end of the audit and was unchanged.

## 3. Root cause of the failed builds (verified from build events)

Build log, both failed deployments: `Running "install" command: npm install` → `npm error code EUNSUPPORTEDPROTOCOL … Unsupported URL Type "workspace:": workspace:*`.

- `apps/api/package.json` declares `"@artify/domain": "workspace:*"`. That syntax is bun/pnpm; `npm install` rejects it.
- The Vercel project installs with **npm without a lockfile**, whereas `CLAUDE.md` and the plan state that Vercel installs with bun. The earlier READY build also used `npm install` and resolved vite 6.4.6, while `bun.lock` pins 6.4.3. So production is built from different dependency versions than CI tests (F-009).
- Impact: every push to `main` since `8ae74ef` is undeployed, and any future push will also fail until fixed. CI on GitHub is green, so the break is invisible there.
- A fix is small (use `*` for the workspace reference, or set the project install command to bun) but is **outside the audit's permitted actions**; it is roadmap task T-01.

## 4. What is actually live (verified)

| Check | Result |
| --- | --- |
| Site reachable, SPA served | Yes |
| Crawl of 141 production routes (all L1 and L2) | 141 loaded, 0 page errors, 0 error panels |
| Contains A7/A12 features (language toggle, "Reset demo data", heading outline) | Yes |
| Contains Phase B | No: API is a separate workspace, never part of the web bundle |
| `/healthz`, `/openapi.json` | Return the SPA HTML (no API deployed) |
| Response headers | HSTS only; no CSP, frame-ancestors, nosniff or referrer policy (F-016) |
| Bundle equals local build | No: asset hashes differ (dependency drift, F-009) |
| Known runtime defect live | HR Employee Lifecycle tabs crash (same code, F-007) |

## 5. Production readiness checklist

| Item | Status |
| --- | --- |
| Deployment pipeline builds `main` | **Failing** (F-001) |
| Install matches the tested lockfile | **No** (F-009) |
| Staging environment | None found |
| Production database | None |
| API hosting | None |
| Authentication / SSO | None |
| Secrets management | Not verified (environment variables not inspected) |
| Domain and TLS | Working (HTTPS with HSTS); DNS and certificate renewal not inspected |
| Security headers | Missing |
| Monitoring, alerting, error tracking | None found |
| Backups and restore tested | None |
| Rollback | Available (rollback candidates `a80940c`, `129f8fe`); procedure undocumented |
| Release gate (deploy only if CI green) | Not configured: Vercel deploys independently of GitHub Actions |
| Documented runbook, SLA, incident process | None |

## 6. Not verified (limits of the audit)

Vercel environment variables, team access controls, domain/DNS settings, build-cache and function settings; runtime logs (no server functions exist); real-user performance. These need the owner's console access or an explicit request.

## 7. Conclusion

The web prototype is available to demonstrate, but production is stale relative to `main`, built from unpinned dependencies, and the pipeline is broken for every future change. A demo audience sees the A12 state of the prototype; nothing of Phase B is visible, and no production-grade capability (accounts, data, audit, operations) exists.


---

# 12 — Complete Gap Register

Audit date: 2026-12-14 · 31 findings: **P0 3 · P1 10 · P2 13 · P3 5**

**How to read this register.** Every finding below is a *verified* defect or gap: "Evidence" says what was run or inspected (commands and artefacts are in report 15). The "Recommended correction" column is a recommendation, not a finding. Items that could not be verified are listed separately in section 3. Priorities follow the audit brief: P0 serious security/data-integrity/core failure; P1 missing critical functionality, broken integration, major deliverable incomplete or significant production blocker; P2 partial functionality, insufficient coverage, improvements; P3 minor.

**Suggested implementation order** (column "Order"): 1 = immediately, higher numbers later. Order and dependencies are consolidated in report 13.

## 1. Summary

| ID | Pri | Phase | Module | Finding | Order | Effort |
| --- | --- | --- | --- | --- | ---: | --- |
| F-002 | P0 | 1, 2 | All; System Management | The web application has no sign-in | 3 | L (3–5 person-weeks incl. provider setup) |
| F-003 | P0 | 2–18 | 16 of 17 modules | All business data is in-memory client state seeded from fictional files; nine modules also save it to browser localStorage (67 key families, unencrypt | 5 | XL (the bulk of Phase C, months) |
| F-004 | P0 | 17 | Financial Accounting | Probe on the unmodified store: a voucher with debit 1000 and credit 400 is accepted, marked POSTED and applied, leaving the trial balance out of balan | 2 | M (1–2 weeks incl. tests) |
| F-001 | P1 | 1 | All (deployment) | The two newest production deployments (commits 8ae74ef and 8debb6d) are in state ERROR | 1 | S (under 1 hour) |
| F-005 | P1 | 17 | Financial Accounting | Base-currency amounts supplied by the caller are applied as given (USD 100 at 0.385 with a base of 99,999 posts 99,999); negative lines are accepted;  | 4 | M |
| F-006 | P1 | 3–18 | All | There is no integration | 6 | XL |
| F-007 | P1 | 10 | Human Resources | Clicking "Disciplinary Registry (1)" or "Separation & EOSB Gratuity (1)", or opening the three L4 URLs, shows the error panel ("Cannot read properties | 2 | S |
| F-008 | P1 | 3, 12–16, all | AI Command Center and 5 module copilots | No AI exists | 9 | XL |
| F-009 | P1 | 1 | Deployment / supply chain | CI installs with `bun install --frozen-lockfile` (bun.lock) | 1 | S |
| F-010 | P1 | 2 (Phase B of plan) | System Management / platform | Built: API foundation, 10 tables, OIDC verification, companies and audit endpoints, 54 tests | 3 | L–XL |
| F-011 | P1 | 1, 2 | All | The top-bar company/branch selector feeds only the dashboard and two System Management company views; `ModuleRunnerProps` carries no company, so no mo | 4 | M–L |
| F-012 | P1 | 4, 5, 17, 18, 2 | Administration, Banking, Compliance, Projects, System Management | Approval-limit and SoD logic exists in five modules' client code independently; System Management's workflow-definition screens do not drive any other | 6 | L |
| F-013 | P1 | 2–18 | 16 of 17 modules | Server audit exists only for companies (append-only table with trigger, same-transaction writes, tested) | 6 | M per wave |
| F-014 | P2 | 2–18 | 12 modules fully; Sales partly | 115 of 129 L3 and 416 of 525 L4 routes render the same content as their parent area; in 12 modules no L4 route has its own screen | 7 | M |
| F-015 | P2 | 2 | API | Isolation is enforced by `tenant_id` filters in application queries; no row-level security; no test creates a second tenant and tries to read the firs | 5 | M |
| F-016 | P2 | 1 | Production web | Production responds with HSTS only; no CSP, no frame protection, no nosniff, no referrer policy. | 8 | S |
| F-017 | P2 | 2 | API | No rate limiting in the API; `trustProxy: true` is unconditional, so client IPs in logs can be spoofed if the API is exposed without a trusted proxy. | 8 | S |
| F-018 | P2 | 1 | Dependencies | `bun audit`: 15 vulnerabilities (2 critical, 3 high, 8 moderate, 2 low): tinypool via vitest (critical, dev only), vite/source-map-js (dev server/buil | 8 | S |
| F-019 | P2 | 1, 2 | Platform | None exists for the web app or the API beyond structured request logs | 9 | M |
| F-020 | P2 | 2–18 | All | Present: 95 web unit/component, 54 API+domain (embedded DB and CI PostgreSQL 16), 11 e2e (12 visual tests skipped: no baselines), axe checks, size bud | 7 | L (ongoing) |
| F-021 | P2 | All | Governance | None found in the repository or its history | 1 | S |
| F-022 | P2 | 1 | Architecture | Deviations: hand-rolled History-API router; a custom form kit instead of react-hook-form + zod; no TanStack Query; web app left at the repository root | 10 | S–M |
| F-023 | P2 | 1 | All | Only the shell (sidebar, top bar, breadcrumbs, panels, 17 module names) is translated; module screens remain English and are forced left-to-right. | 11 | XL |
| F-024 | P2 | 2–18 | All | 10 source files exceed 1,900 lines (largest: systemManagementStore 2,974; CompanySetupManagementView 2,484); 16 of 17 stores embed seed data; 153,105  | 10 | M per module |
| F-025 | P2 | 2–18 | 9 modules | Browser-stored state uses 67 key families with ad-hoc suffixes (`_v1`, `_v2`, upper/lower case); no versioning or migration; "Reset demo data" clears  | 12 | — |
| F-031 | P2 | 2 | API / authorisation | A tenant administrator who is not a member of a company is given the implicit role `admin` in that company, and `ROLE_PERMISSIONS.admin` contains ever | 5 | S |
| F-026 | P3 | 3 | Business Intelligence | Calculated fields use `new Function` after a regex whitelist (digits, operators, parentheses, spaces). | 12 | S |
| F-027 | P3 | 1 | Branding | Page title, meta, package name, API title and shell use the new name | 12 | S |
| F-028 | P3 | 2 | API | Audit append-only is enforced by triggers (a database owner can disable them) with no hash chain; idempotency keys have no expiry or clean-up. | 12 | S |
| F-029 | P3 | 1 | All | axe: 0 critical/serious on main pages in both themes | 12 | S |
| F-030 | P3 | 4, various | Administration; 3 L4 labels | 03.05.01.04 Task Completion page contains placeholder wording; 3 L4 names are only partly found in the module UI. | 12 | S |

## 2. Detail

### F-002 — P0 — All; System Management

| Field | Detail |
| --- | --- |
| Affected phase | 1, 2 |
| Affected module | All; System Management |
| Requirement reference | Authentication, RBAC, separation of duties (audit brief section 11; plan B3/B4) |
| Expected behaviour | Users sign in; permissions and approval limits are enforced on the server. |
| Actual behaviour (verified) | The web application has no sign-in. Anyone can open every module and switch to any persona (including the CFO) from a drop-down. `requiredPermissions` in the navigation data is defined but never read; role permissions are only shown in a modal. The API verifies OIDC tokens but no screen uses it. |
| Evidence | TopBar "Switch Executive Role (Simulate Persona)"; grep for `requiredPermissions` finds only the type and data; `PermissionsModal` is display-only; 0 web files call the API. |
| Affected files / components | src/components/layout/TopBar.tsx, src/components/modals/PermissionsModal.tsx, src/types/erp.ts |
| Root cause | Verified: front-end prototype scope; backend slice (B3) not yet connected. |
| Business impact | Not deployable with real data: any visitor has full access to every module. |
| Recommended correction | Web sign-in against the OIDC provider, typed API client, server-side permission checks (use `decideApproval`/`can`), remove the persona switcher outside demo mode. |
| Dependencies | Identity provider decision; F-010 |
| Estimated complexity | L (3–5 person-weeks incl. provider setup) |
| Suggested order | 3 |

### F-003 — P0 — 16 of 17 modules

| Field | Detail |
| --- | --- |
| Affected phase | 2–18 |
| Affected module | 16 of 17 modules |
| Requirement reference | Data architecture: persistent, transactional database (audit brief section 7) |
| Expected behaviour | Business data lives in a database with constraints, transactions and backups. |
| Actual behaviour (verified) | All business data is in-memory client state seeded from fictional files; nine modules also save it to browser localStorage (67 key families, unencrypted, including HR employee, contract and attendance records). Only System Management has server tables, and only for companies, users, memberships, periods, numbering and audit; none are used by the UI. |
| Evidence | Zero `fetch` calls in modules; `localStorage.setItem` in Administration, Banking, Compliance, HR, Manufacturing, Procurement, Projects, Sales/CRM, System Management; apps/api has 10 tables and 2 resources. |
| Affected files / components | src/modules/*/services/*Store.tsx; apps/api/src/db/schema.ts |
| Root cause | Verified: declared prototype architecture. |
| Business impact | No durability, no multi-user consistency, personal data stored in browsers. |
| Recommended correction | Follow the plan's repository pattern module by module (Finance seam exists), build schemas and APIs per wave; stop persisting personal data to localStorage. |
| Dependencies | F-010, F-002 |
| Estimated complexity | XL (the bulk of Phase C, months) |
| Suggested order | 5 |

### F-004 — P0 — Financial Accounting

| Field | Detail |
| --- | --- |
| Affected phase | 17 |
| Affected module | Financial Accounting |
| Requirement reference | Double-entry, journal validation, balancing, posting and period controls (audit brief section 9) |
| Expected behaviour | A voucher whose debits differ from credits is rejected; posting into a hard-closed period is rejected. |
| Actual behaviour (verified) | Probe on the unmodified store: a voucher with debit 1000 and credit 400 is accepted, marked POSTED and applied, leaving the trial balance out of balance by 600. A voucher dated in HARD_CLOSED period 2026-01 is accepted and applied. |
| Evidence | Audit probe (report 07, P1 and P2) run with the project's own Vitest/jsdom stack: `isTrialBalanceInSync` true before, false after; account debit +500 in the closed period. |
| Affected files / components | src/modules/finance/services/financeStore.tsx (`addJournalEntry`, `postJournalEntry`) |
| Root cause | Verified: no validation in either function; `lockFiscalPeriod` only changes a flag. |
| Business impact | Core financial integrity can be corrupted by any screen or script. |
| Recommended correction | Validate on entry and on posting (balanced, non-zero, period open for the sub-ledger, currency present); enforce again on the server in the posting transaction. |
| Dependencies | F-003 for server-side enforcement; the client-side checks can ship first |
| Estimated complexity | M (1–2 weeks incl. tests) |
| Suggested order | 2 |

### F-001 — P1 — All (deployment)

| Field | Detail |
| --- | --- |
| Affected phase | 1 |
| Affected module | All (deployment) |
| Requirement reference | Deployed product must build from main (plan A11/B1; CLAUDE.md: Vercel auto-deploys main) |
| Expected behaviour | Every push to main produces a READY production deployment. |
| Actual behaviour (verified) | The two newest production deployments (commits 8ae74ef and 8debb6d) are in state ERROR. Production still serves the last good build (a80940c). Every future commit will fail the same way until fixed. |
| Evidence | Vercel deployments dpl_Euiz1q2DMF98Qj2J13uutLTJZTBJ and dpl_54KxRfETw1JpZ6zBL9XUALdmLizW = ERROR; build log: `Running "install" command: npm install` then `npm error code EUNSUPPORTEDPROTOCOL … Unsupported URL Type "workspace:": workspace:*`. GitHub CI was green, so it was not noticed. |
| Affected files / components | apps/api/package.json (`"@artify/domain": "workspace:*"`) |
| Root cause | Verified: the `workspace:*` protocol is valid for bun/pnpm, not for npm, and Vercel installs with npm. |
| Business impact | No change can reach production; the live site is frozen at a80940c. Introduced by the Phase B commit. |
| Recommended correction | Use a dependency spec npm and bun both accept (`"@artify/domain": "*"`), or pin the Vercel install command to bun; confirm with a preview deployment; add a deployment-status check to the release routine. |
| Dependencies | None |
| Estimated complexity | S (under 1 hour) |
| Suggested order | 1 |

### F-005 — P1 — Financial Accounting

| Field | Detail |
| --- | --- |
| Affected phase | 17 |
| Affected module | Financial Accounting |
| Requirement reference | Multi-currency treatment, reversal and correction, consistent hierarchy (audit brief section 9) |
| Expected behaviour | Base amounts are derived from the rate; negative lines rejected; posted entries are reversed, not edited; parent account totals stay consistent. |
| Actual behaviour (verified) | Base-currency amounts supplied by the caller are applied as given (USD 100 at 0.385 with a base of 99,999 posts 99,999); negative lines are accepted; the store exposes no reversal or correction function; after posting to a leaf account the parent control account (1010) is unchanged. |
| Evidence | Audit probe P3–P6 (report 07). |
| Affected files / components | src/modules/finance/services/financeStore.tsx |
| Root cause | Verified |
| Business impact | Wrong base balances, no audit-safe correction path, stale control-account totals on screen. |
| Recommended correction | Compute base amounts from the stored rate, reject non-positive lines, add reverse-voucher, roll balances up the account tree or compute them on read. |
| Dependencies | F-004 |
| Estimated complexity | M |
| Suggested order | 4 |

### F-006 — P1 — All

| Field | Detail |
| --- | --- |
| Affected phase | 3–18 |
| Affected module | All |
| Requirement reference | End-to-end integration (audit brief section 8) |
| Expected behaviour | Procurement→Inventory→AP, Sales→Inventory→AR, Payroll→GL, Assets→GL, Projects↔Construction↔Finance, BI from all modules. |
| Actual behaviour (verified) | There is no integration. A resolver run over all 243 module source files found **0** imports from one module into another; no store reads another store; the only shared code is UI helpers and types. All 15 required integration flows are absent (report 06). |
| Evidence | Import-graph scan (report 15, command C-17). |
| Affected files / components | src/modules/*/services/*Store.tsx |
| Root cause | Verified: stores were built as independent mocks; plan places integration in Phase C waves. |
| Business impact | The product is 17 separate demos, not one ecosystem. |
| Recommended correction | Introduce the event/posting layer on the server (journal posting API, stock movement API), then connect module by module per the wave plan. |
| Dependencies | F-003, F-010 |
| Estimated complexity | XL |
| Suggested order | 6 |

### F-007 — P1 — Human Resources

| Field | Detail |
| --- | --- |
| Affected phase | 10 |
| Affected module | Human Resources |
| Requirement reference | HR Employee Lifecycle 09.07 (Disciplinary, Separation/EOSB) |
| Expected behaviour | The tabs and transactions 09.07.01.03–.05 open. |
| Actual behaviour (verified) | Clicking "Disciplinary Registry (1)" or "Separation & EOSB Gratuity (1)", or opening the three L4 URLs, shows the error panel ("Cannot read properties of undefined (reading 'replace')" / "(reading 'it')"). Live in production (same web code). |
| Evidence | Runtime crawl (3 of 795 routes) and a click test; a sweep of 430 tabs on all 124 areas found no other crash. |
| Affected files / components | src/modules/hr/components/lifecycle/EmployeeLifecycleView.tsx lines 414, 469 |
| Root cause | Verified for Disciplinary: `warningLevel` is optional (`warningLevel?: string`) and absent from seed records, but `.replace()` is called unguarded. Not verified for Separation (message differs). |
| Business impact | Two core HR workflows (discipline, end-of-service) unusable; the smoke test only clicks area buttons so it never saw this. |
| Recommended correction | Guard optional fields, fix seed data, extend the smoke test to click inner tabs (the audit sweep script can be adopted). |
| Dependencies | None |
| Estimated complexity | S |
| Suggested order | 2 |

### F-008 — P1 — AI Command Center and 5 module copilots

| Field | Detail |
| --- | --- |
| Affected phase | 3, 12–16, all |
| Affected module | AI Command Center and 5 module copilots |
| Requirement reference | AI architecture and functionality (audit brief section 10) |
| Expected behaviour | Working AI services with model calls, tools, permissions, logging, cost control and human approval. |
| Actual behaviour (verified) | No AI exists. All six AI experiences (AI Command Center; Quality, SCM, Assets, Budgeting, Construction copilots) match keywords with `includes()` and return canned text after `setTimeout`. `@google/genai` is a dependency but never imported. Two screens are labelled "Gemini QMS Core" and "Gemini Flash 2.5"; `metadata.json` declares a server-side Gemini capability that does not exist. |
| Evidence | Code scan (report 08); only network call in src is the optional data-source fetch. |
| Affected files / components | src/components/pages/AICommandCenterView.tsx, src/modules/*/components/ai/*, metadata.json |
| Root cause | Verified: UI shells, as CLAUDE.md states. |
| Business impact | Misleading to users and customers; AI vision unimplemented. |
| Recommended correction | Remove or relabel the claims now; build the AI service on the server (plan Phase D) with tool-calling bounded by the same permission checks. |
| Dependencies | F-002, F-010 |
| Estimated complexity | XL |
| Suggested order | 9 |

### F-009 — P1 — Deployment / supply chain

| Field | Detail |
| --- | --- |
| Affected phase | 1 |
| Affected module | Deployment / supply chain |
| Requirement reference | Reproducible builds; dependency management |
| Expected behaviour | Production builds use the same locked dependency versions that CI tested. |
| Actual behaviour (verified) | CI installs with `bun install --frozen-lockfile` (bun.lock). Vercel runs `npm install`, ignoring bun.lock: the production build used vite 6.4.6 while the lockfile pins 6.4.3; production asset hashes differ from a local build of the same code; the Vercel install reported "3 vulnerabilities (1 moderate, 2 critical)". CLAUDE.md states Vercel installs with bun, which the build log contradicts. |
| Evidence | Vercel build log for dpl_D3782RBGAiGNEG2NrWPLMRoVschp; `bun audit` (15 findings) on the lockfile. |
| Affected files / components | package.json, bun.lock, vercel.json, CLAUDE.md |
| Root cause | Verified: no package-lock.json and no vercel.json install command, so Vercel falls back to npm. |
| Business impact | Deployed code is not the tested code; supply-chain drift. |
| Recommended correction | Set `installCommand: "bun install --frozen-lockfile"` in vercel.json (or commit a package-lock and use npm everywhere); correct CLAUDE.md. |
| Dependencies | F-001 |
| Estimated complexity | S |
| Suggested order | 1 |

### F-010 — P1 — System Management / platform

| Field | Detail |
| --- | --- |
| Affected phase | 2 (Phase B of plan) |
| Affected module | System Management / platform |
| Requirement reference | Backend platform B1–B10 |
| Expected behaviour | API-backed module 01 with sign-in, workflow engine, observability and backups. |
| Actual behaviour (verified) | Built: API foundation, 10 tables, OIDC verification, companies and audit endpoints, 54 tests. Not built: web sign-in, typed client, `http` repository for System Management, users/roles/workflow/periods/numbering/notification APIs, workflow engine and worker (B6), observability and backups (B10), object storage, background jobs. |
| Evidence | apps/api (7 routes), plan Phase B status. |
| Affected files / components | apps/api/* |
| Root cause | Verified: work in progress. |
| Business impact | Backend cannot yet carry any module. |
| Recommended correction | Complete Phase B as planned (report 13). |
| Dependencies | Owner decisions: hosting region, OIDC provider |
| Estimated complexity | L–XL |
| Suggested order | 3 |

### F-011 — P1 — All

| Field | Detail |
| --- | --- |
| Affected phase | 1, 2 |
| Affected module | All |
| Requirement reference | Multi-company and branch structure (audit brief section 7) |
| Expected behaviour | The selected company/branch scopes every module's data. |
| Actual behaviour (verified) | The top-bar company/branch selector feeds only the dashboard and two System Management company views; `ModuleRunnerProps` carries no company, so no module is company-scoped. |
| Evidence | Grep of `selectedCompanyId` (5 files); `moduleRegistry.ts`. |
| Affected files / components | src/App.tsx, src/navigation/moduleRegistry.ts |
| Root cause | Verified |
| Business impact | Multi-company is cosmetic; cross-company data could be mixed once real data exists. |
| Recommended correction | Add company context to the session (API already binds `X-Company-Id` to memberships) and scope every repository call. |
| Dependencies | F-002, F-010 |
| Estimated complexity | M–L |
| Suggested order | 4 |

### F-012 — P1 — Administration, Banking, Compliance, Projects, System Management

| Field | Detail |
| --- | --- |
| Affected phase | 4, 5, 17, 18, 2 |
| Affected module | Administration, Banking, Compliance, Projects, System Management |
| Requirement reference | Central workflows, approvals and SoD |
| Expected behaviour | One configurable workflow engine used by all modules; limits and SoD enforced where data is written. |
| Actual behaviour (verified) | Approval-limit and SoD logic exists in five modules' client code independently; System Management's workflow-definition screens do not drive any other module. The correct policy exists server-side only in `packages/domain` (tested), with no route using it yet. |
| Evidence | Zero cross-module imports; `decideApproval` not called by any route. |
| Affected files / components | src/modules/administration/services/workflowEngineService.ts, src/modules/banking-treasury/services/bankingWorkflowEngine.ts, packages/domain/src/policy.ts |
| Root cause | Verified |
| Business impact | Controls can be bypassed from the browser. |
| Recommended correction | Plan B6: server workflow engine; call `decideApproval` in every approval endpoint. |
| Dependencies | F-010 |
| Estimated complexity | L |
| Suggested order | 6 |

### F-013 — P1 — 16 of 17 modules

| Field | Detail |
| --- | --- |
| Affected phase | 2–18 |
| Affected module | 16 of 17 modules |
| Requirement reference | Audit trail / audit history (audit brief sections 7, 9, 11) |
| Expected behaviour | Every create/update/approve/post is recorded immutably on the server. |
| Actual behaviour (verified) | Server audit exists only for companies (append-only table with trigger, same-transaction writes, tested). The other modules keep client-side logs in memory/localStorage that a user can alter; the System Management audit viewer shows mock events. |
| Evidence | Report 09; apps/api audit tests vs web stores. |
| Affected files / components | src/modules/system-management/services/systemManagementStore.tsx |
| Root cause | Verified |
| Business impact | No tamper-evident history for financial or HR changes. |
| Recommended correction | Use `writeAudit` in every posting/approval endpoint as each module moves to the API. |
| Dependencies | F-003 |
| Estimated complexity | M per wave |
| Suggested order | 6 |

### F-014 — P2 — 12 modules fully; Sales partly

| Field | Detail |
| --- | --- |
| Affected phase | 2–18 |
| Affected module | 12 modules fully; Sales partly |
| Requirement reference | Correct navigation and route per hierarchy item (audit brief section 6) |
| Expected behaviour | Each L3/L4 URL opens its own transaction screen or selects its tab. |
| Actual behaviour (verified) | 115 of 129 L3 and 416 of 525 L4 routes render the same content as their parent area; in 12 modules no L4 route has its own screen. Functions are reachable by clicking tabs inside the area, so these items are counted as UI-level only. |
| Evidence | Runtime crawl, word-shingle similarity ≥0.9 (report 04). |
| Affected files / components | src/modules/*/*ModuleRunner.tsx |
| Root cause | Verified: runners map area → view and ignore the transaction id. |
| Business impact | Deep links and the global search land on the wrong place; coverage overstated if counted by menu entries. |
| Recommended correction | Pass `transaction?.id` to each view as `initialTab`, as System Management and HR already do. |
| Dependencies | None |
| Estimated complexity | M |
| Suggested order | 7 |

### F-015 — P2 — API

| Field | Detail |
| --- | --- |
| Affected phase | 2 |
| Affected module | API |
| Requirement reference | Tenant and company data isolation (audit brief section 11) |
| Expected behaviour | Cross-tenant access impossible, proven by tests and database policies. |
| Actual behaviour (verified) | Isolation is enforced by `tenant_id` filters in application queries; no row-level security; no test creates a second tenant and tries to read the first tenant's data. |
| Evidence | Migrations contain no policies; api.test.ts has a single tenant. |
| Affected files / components | apps/api/src/routes/*.ts, apps/api/drizzle/*.sql |
| Root cause | Verified |
| Business impact | One missing filter in a future route leaks data across tenants. |
| Recommended correction | Add a cross-tenant test per route as a standing rule; adopt row-level security with a per-request setting. |
| Dependencies | None |
| Estimated complexity | M |
| Suggested order | 5 |

### F-016 — P2 — Production web

| Field | Detail |
| --- | --- |
| Affected phase | 1 |
| Affected module | Production web |
| Requirement reference | Secure headers (audit brief section 11) |
| Expected behaviour | CSP, X-Frame-Options/frame-ancestors, X-Content-Type-Options, Referrer-Policy. |
| Actual behaviour (verified) | Production responds with HSTS only; no CSP, no frame protection, no nosniff, no referrer policy. |
| Evidence | `curl -I https://erp.artifysols.com/`. |
| Affected files / components | vercel.json |
| Root cause | Verified: no headers configured. |
| Business impact | Clickjacking and content-sniffing exposure; no defence in depth against XSS. |
| Recommended correction | Add a `headers` block in vercel.json with a tested CSP. |
| Dependencies | None |
| Estimated complexity | S |
| Suggested order | 8 |

### F-017 — P2 — API

| Field | Detail |
| --- | --- |
| Affected phase | 2 |
| Affected module | API |
| Requirement reference | Rate limiting and abuse controls |
| Expected behaviour | Per-client rate limits and lockout handled at the edge or in the API. |
| Actual behaviour (verified) | No rate limiting in the API; `trustProxy: true` is unconditional, so client IPs in logs can be spoofed if the API is exposed without a trusted proxy. |
| Evidence | apps/api/src/app.ts; no rate-limit dependency. |
| Affected files / components | apps/api/src/app.ts |
| Root cause | Verified |
| Business impact | Brute-force and denial-of-service exposure once deployed. |
| Recommended correction | Add rate limiting per IP and per user; make `trustProxy` configurable. |
| Dependencies | Hosting decision |
| Estimated complexity | S |
| Suggested order | 8 |

### F-018 — P2 — Dependencies

| Field | Detail |
| --- | --- |
| Affected phase | 1 |
| Affected module | Dependencies |
| Requirement reference | Dependency vulnerabilities (audit brief section 11) |
| Expected behaviour | No known critical/high vulnerabilities in the shipped or build toolchain. |
| Actual behaviour (verified) | `bun audit`: 15 vulnerabilities (2 critical, 3 high, 8 moderate, 2 low): tinypool via vitest (critical, dev only), vite/source-map-js (dev server/build), and `@google/genai` → protobufjs/ws. `@google/genai` is never imported yet installed. None is evidently in the shipped bundle. |
| Evidence | Report 15 command C-14. |
| Affected files / components | package.json, bun.lock |
| Root cause | Verified |
| Business impact | Developer/CI toolchain exposure; unused runtime dependency adds risk. |
| Recommended correction | Remove `@google/genai` until used; update vite/vitest within range; re-run the audit in CI. |
| Dependencies | None |
| Estimated complexity | S |
| Suggested order | 8 |

### F-019 — P2 — Platform

| Field | Detail |
| --- | --- |
| Affected phase | 1, 2 |
| Affected module | Platform |
| Requirement reference | Observability, backup and recovery, retention (audit brief sections 7, 11, 13) |
| Expected behaviour | Error reporting, metrics, backups with tested restore, retention policy. |
| Actual behaviour (verified) | None exists for the web app or the API beyond structured request logs. Plan item B10 not started. |
| Evidence | No monitoring dependency; no backup scripts; no retention rules. |
| Affected files / components | — |
| Root cause | Verified: not started |
| Business impact | Failures and data loss would go unnoticed or unrecoverable. |
| Recommended correction | Plan B10. |
| Dependencies | Hosting decision |
| Estimated complexity | M |
| Suggested order | 9 |

### F-020 — P2 — All

| Field | Detail |
| --- | --- |
| Affected phase | 2–18 |
| Affected module | All |
| Requirement reference | Testing and QA (audit brief section 12) |
| Expected behaviour | Unit, component, API, DB, integration, e2e, financial, workflow, permission, regression, performance and security tests. |
| Actual behaviour (verified) | Present: 95 web unit/component, 54 API+domain (embedded DB and CI PostgreSQL 16), 11 e2e (12 visual tests skipped: no baselines), axe checks, size budget. Absent: behavioural tests for 14 of 17 modules, integration tests, web permission tests, performance and security tests, VAT/AP/AR/bank-reconciliation/FX tests. |
| Evidence | Report 10. |
| Affected files / components | src/test, e2e, apps/api/src |
| Root cause | Verified |
| Business impact | Defects such as F-004 and F-007 passed CI. |
| Recommended correction | Add behavioural tests per module as each moves to the API; adopt the audit's tab-sweep in CI. |
| Dependencies | None |
| Estimated complexity | L (ongoing) |
| Suggested order | 7 |

### F-021 — P2 — Governance

| Field | Detail |
| --- | --- |
| Affected phase | All |
| Affected module | Governance |
| Requirement reference | Authoritative sources (audit brief section 3) |
| Expected behaviour | Approved 18-phase roadmap, acceptance criteria and the original hierarchy document are available. |
| Actual behaviour (verified) | None found in the repository or its history. The phase structure is inferred from navigation metadata; hierarchy L2–L4 names could not be compared with the original. |
| Evidence | Search of all branches, history and content (report 15). |
| Affected files / components | — |
| Root cause | Verified |
| Business impact | Phase status cannot be proven against acceptance criteria. |
| Recommended correction | Supply `Comprehensive_ERP_Module_Hierarchy-1.md` and the phase specifications; re-run the audit. |
| Dependencies | Owner |
| Estimated complexity | S |
| Suggested order | 1 |

### F-022 — P2 — Architecture

| Field | Detail |
| --- | --- |
| Affected phase | 1 |
| Affected module | Architecture |
| Requirement reference | Alignment with the planned architecture (plan section 4.1) |
| Expected behaviour | React Router, react-hook-form + zod, TanStack Query, web in `apps/web`. |
| Actual behaviour (verified) | Deviations: hand-rolled History-API router; a custom form kit instead of react-hook-form + zod; no TanStack Query; web app left at the repository root; plan items A4/A5 are marked done but narrower than written. The API choices (Fastify, Drizzle, OIDC, PostgreSQL) match the plan. |
| Evidence | Report 05. |
| Affected files / components | src/navigation, src/components/common/FormField.tsx |
| Root cause | Verified: pragmatic choices, documented in the plan/ADR |
| Business impact | Moderate: no blocker; more custom code to maintain. |
| Recommended correction | Decide explicitly whether to keep the custom router/kit and amend the plan, or migrate when real data fetching arrives (TanStack Query). |
| Dependencies | None |
| Estimated complexity | S–M |
| Suggested order | 10 |

### F-023 — P2 — All

| Field | Detail |
| --- | --- |
| Affected phase | 1 |
| Affected module | All |
| Requirement reference | Arabic and RTL (plan decision 6) |
| Expected behaviour | Full translation before first customer go-live. |
| Actual behaviour (verified) | Only the shell (sidebar, top bar, breadcrumbs, panels, 17 module names) is translated; module screens remain English and are forced left-to-right. |
| Evidence | `<main dir="ltr">`; messages.ts has 55 keys. |
| Affected files / components | src/i18n, src/App.tsx |
| Root cause | Verified: scoped as groundwork |
| Business impact | Not usable in Arabic beyond navigation. |
| Recommended correction | Translate module by module with the rollout waves. |
| Dependencies | Phase C |
| Estimated complexity | XL |
| Suggested order | 11 |

### F-024 — P2 — All

| Field | Detail |
| --- | --- |
| Affected phase | 2–18 |
| Affected module | All |
| Requirement reference | Maintainability |
| Expected behaviour | Modest file sizes; seed data separated from logic. |
| Actual behaviour (verified) | 10 source files exceed 1,900 lines (largest: systemManagementStore 2,974; CompanySetupManagementView 2,484); 16 of 17 stores embed seed data; 153,105 lines of application code. |
| Evidence | `wc -l` ranking (report 05). |
| Affected files / components | see list |
| Root cause | Verified |
| Business impact | Slow reviews and higher defect risk when modules move to the API. |
| Recommended correction | Split during each module's repository migration. |
| Dependencies | None |
| Estimated complexity | M per module |
| Suggested order | 10 |

### F-025 — P2 — 9 modules

| Field | Detail |
| --- | --- |
| Affected phase | 2–18 |
| Affected module | 9 modules |
| Requirement reference | Migration strategy and data retention |
| Expected behaviour | Versioned stored state with migrations and retention rules. |
| Actual behaviour (verified) | Browser-stored state uses 67 key families with ad-hoc suffixes (`_v1`, `_v2`, upper/lower case); no versioning or migration; "Reset demo data" clears all of it. |
| Evidence | Report 05. |
| Affected files / components | src/modules/*/services |
| Root cause | Verified |
| Business impact | Schema changes can break saved browser state; moot once data is server-side. |
| Recommended correction | Do not invest here; remove local persistence per module as it moves to the API. |
| Dependencies | F-003 |
| Estimated complexity | — |
| Suggested order | 12 |

### F-031 — P2 — API / authorisation

| Field | Detail |
| --- | --- |
| Affected phase | 2 |
| Affected module | API / authorisation |
| Requirement reference | Separation of duties between administration and financial posting (audit brief sections 9, 11) |
| Expected behaviour | A system administrator can manage the platform without implicitly being able to create, post, reverse or delete financial documents. |
| Actual behaviour (verified) | A tenant administrator who is not a member of a company is given the implicit role `admin` in that company, and `ROLE_PERMISSIONS.admin` contains every permission including CREATE, POST, REVERSE and DELETE. Only approval is held back (approval limit is null, so `decideApproval` returns NO_APPROVAL_AUTHORITY). No financial endpoints exist yet, so nothing is exposed today. |
| Evidence | apps/api/src/session.ts (tenant-admin branch), packages/domain/src/policy.ts (`admin: PERMISSIONS`). |
| Affected files / components | apps/api/src/session.ts, packages/domain/src/policy.ts |
| Root cause | Verified: convenience default chosen for the first slice. |
| Business impact | Once posting endpoints exist, an administrator could post or reverse entries without a finance role, weakening SoD. |
| Recommended correction | Give implicit admin only platform permissions (ADMIN, VIEW), never POST/REVERSE/DELETE; test it with the same policy tests. |
| Dependencies | None (do before the first posting endpoint, T-16) |
| Estimated complexity | S |
| Suggested order | 5 |

### F-026 — P3 — Business Intelligence

| Field | Detail |
| --- | --- |
| Affected phase | 3 |
| Affected module | Business Intelligence |
| Requirement reference | Safe expression evaluation |
| Expected behaviour | No dynamic code evaluation. |
| Actual behaviour (verified) | Calculated fields use `new Function` after a regex whitelist (digits, operators, parentheses, spaces). |
| Evidence | reportExecutionEngine.ts:211 |
| Affected files / components | src/modules/business-intelligence/services/reportExecutionEngine.ts |
| Root cause | Verified: guarded; risk low |
| Business impact | Low today; fragile if the whitelist is loosened. |
| Recommended correction | Replace with a small arithmetic parser. |
| Dependencies | None |
| Estimated complexity | S |
| Suggested order | 12 |

### F-027 — P3 — Branding

| Field | Detail |
| --- | --- |
| Affected phase | 1 |
| Affected module | Branding |
| Requirement reference | Product naming (audit brief section 2) |
| Expected behaviour | "Artify Financial Ecosystem" everywhere. |
| Actual behaviour (verified) | Page title, meta, package name, API title and shell use the new name. Remaining: all raster logo files in `public/brand/` read "NEXT GEN ERP SYSTEM" (lockups, wordmarks, OG image); seed company "Artify Future Generation Holding Group SAOC" in Administration data; one legacy mention in CLAUDE.md (intentional). |
| Evidence | grep and image inspection (report 15). |
| Affected files / components | public/brand/*, src/modules/administration/data/mockAdministrationData.ts |
| Root cause | Verified |
| Business impact | Brand inconsistency in the UI header and social previews. |
| Recommended correction | Needs an AFE vector logo (design input). |
| Dependencies | Design |
| Estimated complexity | S |
| Suggested order | 12 |

### F-028 — P3 — API

| Field | Detail |
| --- | --- |
| Affected phase | 2 |
| Affected module | API |
| Requirement reference | Audit immutability and housekeeping |
| Expected behaviour | Tamper-evident audit; expiry of idempotency keys. |
| Actual behaviour (verified) | Audit append-only is enforced by triggers (a database owner can disable them) with no hash chain; idempotency keys have no expiry or clean-up. |
| Evidence | apps/api/drizzle/0001, schema.ts |
| Affected files / components | apps/api/drizzle/* |
| Root cause | Verified |
| Business impact | Low now; matters at scale and for assurance. |
| Recommended correction | Restrict the application role to INSERT/SELECT on audit_log; add a clean-up job (B6 worker). |
| Dependencies | Worker |
| Estimated complexity | S |
| Suggested order | 12 |

### F-029 — P3 — All

| Field | Detail |
| --- | --- |
| Affected phase | 1 |
| Affected module | All |
| Requirement reference | Accessibility |
| Expected behaviour | WCAG AA without runtime repair. |
| Actual behaviour (verified) | axe: 0 critical/serious on main pages in both themes. Heading order is repaired at runtime with `aria-level`, not in markup; a few contrast edge cases remain on tinted panels. |
| Evidence | Plan A8/A12 scans; e2e axe test. |
| Affected files / components | src/components/common/HeadingOutlineHost.tsx |
| Root cause | Verified |
| Business impact | Low |
| Recommended correction | Correct heading tags during module migrations. |
| Dependencies | None |
| Estimated complexity | S |
| Suggested order | 12 |

### F-030 — P3 — Administration; 3 L4 labels

| Field | Detail |
| --- | --- |
| Affected phase | 4, various |
| Affected module | Administration; 3 L4 labels |
| Requirement reference | No placeholder presented as a feature |
| Expected behaviour | No placeholder wording. |
| Actual behaviour (verified) | 03.05.01.04 Task Completion page contains placeholder wording; 3 L4 names are only partly found in the module UI. |
| Evidence | Runtime crawl text scan; name evidence (report 04). |
| Affected files / components | src/modules/administration/components/tasks |
| Root cause | Verified |
| Business impact | Low |
| Recommended correction | Review the three items against the original hierarchy. |
| Dependencies | F-021 |
| Estimated complexity | S |
| Suggested order | 12 |

## 3. Not verified (no finding raised; evidence insufficient)

- Correctness of VAT, accounts-payable, accounts-receivable, bank-reconciliation and FX-revaluation calculations: no tests exist and they were not independently recomputed (only journal posting, statements and period flags were probed).
- Whether the original hierarchy document matches the shipped L2–L4 names (document not available, F-021).
- Acceptance criteria of each phase (not available).
- Vercel environment variables, domain/DNS configuration, access controls, backup status of the hosting account (not exposed to this audit).
- Behaviour of every individual L4 transaction (workflows were verified at area level by route, tab sweep and selected tests, not transaction by transaction).
- Penetration resistance: no destructive or intrusive testing was performed (by instruction).


---

# 13 — Remaining Development Roadmap

Audit date: 2026-12-14. Estimates are planning ranges (S under 1 week, M 1–2 weeks, L 3–5 weeks, XL 6+ weeks, one experienced engineer) based on the effort in `docs/DEVELOPMENT_PLAN.md` and the sizes measured in this audit; they are not commitments. No rewrite of working components is recommended: every task below extends or connects what exists.

## 1. Sequence and parallelism

```
Immediately (parallel, independent):  T-01  T-03  T-04  T-05  T-06
Then:                                  T-02 (client-side first)  ──────────────┐
Owner decisions (hosting region, OIDC provider) ──► T-07 ─► T-08, T-09, T-10, T-11, T-31
Phase 2 / platform:                    T-07 ─► T-13 ─► T-14
Module waves (strict order):           T-16 (Finance) ─► T-17 (P2P) ─► T-18 (O2C) ─► T-19 (Banking)
                                       T-20 (Inventory/SCM, after T-17)   T-21 (Projects, after T-17/18)
                                       T-22 (Budget/Assets)  T-23 (HR)  T-24 (Mfg/Quality)  T-25 (Compliance/BI/Admin, last)
Cross-cutting, in parallel with waves: T-15, T-26, T-27, T-29, T-30
AI:                                    T-28 after T-07, T-14, T-16
Release:                               T-31, T-32 ─► T-33
```

**Can run independently now:** T-01, T-03, T-04, T-05, T-06, T-12, T-15, T-30 (partly). **Must be sequential:** identity before authorisation before approvals before AI; Finance before every module that posts to it; Procurement before Inventory/AP matching; Sales after Inventory.

## 2. Tasks by stage

### Stage 1 — Critical security and data-integrity fixes

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-01 | P1 | 1 | Deployment | Production deploys build again; deps match CI | F-001, F-009 | S | Replace `workspace:*`; add `installCommand` to bun (or npm lockfile); correct CLAUDE.md | Vercel deployment for main is READY and serves the new commit; build log shows the locked versions | — |
| T-02 | P0 | 17 | Finance | Unbalanced vouchers and closed-period postings are rejected; base amounts derived; negative lines rejected; reverse-voucher added | F-004, F-005 | M | Add validation to `addJournalEntry`/`postJournalEntry`; reversal; parent roll-up or computed-on-read | Re-run the audit probes P1–P6: all now rejected/consistent; new tests committed; trial balance stays in sync | — |
| T-03 | P1 | 10 | HR | Employee Lifecycle tabs and L4 09.07.01.03–.05 open; inner tabs covered by tests | F-007 | S | Guard optional fields, fix seed, add the tab-sweep to the smoke test | Tab sweep over 124 areas reports 0 crashes; direct URLs render | — |
| T-04 | P2 | 1 | Production web | Security headers served | F-016 | S | `headers` block with CSP, frame-ancestors, nosniff, referrer policy | `curl -I` shows all headers; app works with CSP (e2e passes) | — |
| T-05 | P1 | 1, 3, 12–16 | AI labels, dependencies | No false "Gemini" claims; unused vulnerable dependency removed; toolchain patched | F-008 (labels), F-018 | S | Relabel copilots as demo simulations; remove `@google/genai`; update vite/vitest | `bun audit` shows no critical/high; no UI string claims a model | — |

### Stage 2 — Core architecture corrections

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-06 | P2 | All | Governance | Approved hierarchy, roadmap and acceptance criteria in the repository | F-021, F-030 | S | Owner supplies the documents; re-run this audit against them | Reports 02/04 regenerated with "Not Verified" reduced to 0 | — |
| T-07 | P0 | 1, 2 | Platform | Users sign in; the API decides what they may do; persona switcher only in demo mode | F-002 | L | Choose the OIDC provider; web sign-in, typed client from `/openapi.json`, session store | e2e: unauthenticated visitor sees only sign-in; permission test per role; no mock persona in production build | Owner decision: provider |
| T-08 | P1 | 1, 2 | Platform | Company/branch context applies to every module and every API call | F-011 | M | Add company to session and `ModuleRunnerProps`; scope repositories | Switching company changes data in every migrated module; cross-company test passes | T-07 |
| T-09 | P2 | 2 | API | Cross-tenant isolation proven and enforced by the database; implicit admin role limited to platform permissions | F-015, F-031 | M | Second-tenant tests for every route; row-level security | Tests fail if a route omits tenant scoping; RLS enabled on tenant tables | — |
| T-10 | P2 | 2 | API | Rate limiting; trusted-proxy setting | F-017 | S | Add limiter; make `trustProxy` configurable | Burst test returns 429; spoofed header ignored without trusted proxy | Hosting decision |
| T-11 | P2 | 1, 2 | Platform | Error reporting, traces, metrics, backups with restore drill, retention policy | F-019 | M | Plan B10 | Restore drill on staging succeeds; alert fires on injected error | Hosting decision |
| T-12 | P2 | 1 | Architecture | Router/form-kit/query decisions recorded | F-022 | S | ADR: keep or migrate | ADR merged; plan updated | — |

### Stage 3 — Incomplete phase deliverables

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-13 | P1 | 2 | System Management | Module 01 runs on the API | F-010, F-013 | XL | API + `http` repository for users, roles, workflow, periods, numbering, notifications, integrations, security policies; audit viewer on `/v1/audit-log` | No mock data in module 01; all 96 hierarchy items operate on the API; audit rows for every change | T-07, T-08 |
| T-14 | P1 | 2 (+ all) | Workflow | Configurable approval chains, delegation and escalation on the server | F-012 | L | Workflow engine and worker (plan B6); call `decideApproval` in approval endpoints | Own-document and over-limit approvals fail through direct API calls; escalation timer test | T-13 |

### Stage 4 — Incomplete ERP module functionality

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-15 | P2 | 2–18 | 12 modules | Each L3/L4 URL selects its own screen/tab | F-014 | M | Pass `transaction?.id` as the initial tab as SM/HR do | Crawl shows distinct screens for all transaction routes where a tab exists | — |
| T-16 | P1 | 17 | Finance (wave 1) | Ledger, vouchers, periods and statements on the database | F-003, F-006 | XL | Posting API with idempotency, number series, period locks, audit; seed Demo Holding ledger | Trial balance and statements computed server-side match the client reference tests | T-02, T-13 |
| T-17 | P1 | 6, 8, 17 | Procurement, Inventory, Finance (wave 2) | Procure-to-pay on the server | F-003, F-006 | XL | PO→GRN→stock→AP invoice→payment postings | Three-way match test posts one balanced voucher and one stock movement | T-16 |
| T-18 | P1 | 7, 8, 17 | Sales, Inventory, Finance (wave 3) | Order-to-cash on the server | F-003, F-006 | XL | SO→delivery→stock→AR invoice→receipt | Delivery reduces stock and posts COGS; receipt clears AR | T-16, T-17 |
| T-19 | P1 | 5, 17 | Banking & Treasury (wave 4) | Bank accounts, payments, reconciliation on the server | F-003, F-006 | L–XL | Statement import, matching, payment runs with dual approval | Reconciliation test; payment above limit blocked | T-14, T-16 |
| T-20 | P1 | 8, 13 | Inventory, SCM (wave 5) | Warehouse and supply chain on the server | F-003, F-006 | XL | Stock ledger, valuation, planning | Stock ledger reconciles to Finance | T-17 |
| T-21 | P1 | 11, 16 | Projects, Construction (wave 6) | Job costing and contract billing on the server | F-003, F-006 | XL | Cost capture from procurement/HR/inventory; IPC to AR | Project P&L equals the sum of source postings | T-17, T-18 |
| T-22 | P1 | 12, 14 | Budgeting, Assets (wave 7) | Budgets with commitment control; asset register with depreciation postings | F-003, F-006 | L | Budget check in PO flow; depreciation run posts to GL | Over-budget PO blocked; depreciation voucher balanced | T-16, T-17 |
| T-23 | P1 | 10 | HR (wave 8) | Payroll, WPS and leave on the server; personal data protected | F-003, F-006 | XL | Payroll run posting to GL; remove browser storage of personal data | Payroll voucher balanced; no personal data in localStorage | T-16, T-14 |
| T-24 | P1 | 9, 15 | Manufacturing, Quality (wave 9) | Production and quality on the server | F-003, F-006 | XL | Issue/receipt to stock, WIP to GL, NCR quarantine | WIP reconciles; NCR blocks stock | T-20 |
| T-25 | P1 | 18, 3, 4 | Compliance, BI, Administration (wave 10) | Analytics on real data; SoD from real roles; admin workflows | F-003, F-006 | XL | BI over warehouse views; SoD checks on live permissions | Benford test on ledger data; SoD report matches roles | T-16…T-24 |

### Stage 5 — Missing module integrations

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-26 | P1 | All | Platform | Event/posting layer used by all modules | F-006 | L | Transactional outbox + posting API; replace per-module mocks as each wave lands | Integration test matrix in report 06 turns green flow by flow | T-16 |

### Stage 6 — Financial integrity corrections

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-27 | P2 | 17 | Finance | VAT, AP, AR, bank, FX logic proven by tests | F-020 | M | Property tests and fixtures (including Oman VAT 5%, OMR 3 decimals, FX) | Test suite covers each rule in report 07 section 4 | T-02 |

### Stage 7 — AI functionality completion

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-28 | P1 | All | AI | Server-side AI service with tool calling bound to the permission checks, logging and cost limits | F-008 | XL | Plan Phase D; human approval for any action that writes | AI action without permission fails; every call logged with user, prompt hash, tools, cost | T-07, T-14, T-16 |

### Stage 8 — Testing and quality improvements

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-29 | P2 | All | QA | Behavioural, integration, permission, performance, security tests; visual baselines | F-020 | L (ongoing) | Add per wave; run "Update screenshots"; load and security test plans | Coverage targets in report 14 met; screenshots enforced in CI | — |
| T-30 | P3 | All | Quality of code | Large files split; markup headings corrected | F-024, F-029, F-026 | M per module | Refactor during each migration | No file above 1,200 lines; no runtime aria-level repair needed | Waves |

### Stage 9 — Production deployment readiness

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-31 | P1 | All | Operations | Staging and production environments, secrets management, CI/CD with deployment gate | F-001, F-019 | M | Container host for API and worker, managed PostgreSQL, preview per PR | Release checklist (report 14) passes on staging | Hosting decision |
| T-32 | P1 | All | Security | Authorised penetration test and remediation | F-002, F-015, F-016, F-017 | M | External test under written authorisation | No open critical/high findings | T-07…T-10 |

### Stage 10 — Final acceptance and release

| Task | Pri | Phase | Module | Required outcome | Findings | Effort | Work | Acceptance / verification | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-33 | P1 | All | Release | Final acceptance checklist signed off | All | S | Run report 14 end to end | Every checklist item passes with evidence | All above |

## 3. Owner decisions that gate work

1. Hosting provider and **data region** (gates T-10, T-11, T-31; Oman/GCC data-residency expectations).
2. **OIDC identity provider** (gates T-07 and everything after it).
3. The approved **hierarchy, roadmap and acceptance criteria** (T-06).
4. Pilot customer and MVP scope (plan decision 4; the plan proposes waves 1–4).
5. AFE vector logo (design input; F-027).

## 4. First two weeks (suggested)

Week 1: T-01, T-03, T-04, T-05, T-06 (all small, independent) and T-02 client-side validation. Week 2: finish T-02 with its tests, start T-07 once the provider is chosen, run "Update screenshots" and adopt the tab-sweep as a CI check (T-29).


---

# 14 — Final Acceptance Checklist

Audit date: 2026-12-14. Status as of this audit; every FAIL carries the finding or report that explains it. Use this list at the end of Phase C to decide release readiness (roadmap T-33).

Legend: **PASS** verified by evidence · **PARTIAL** some of the requirement is met · **FAIL** not met · items not examined are listed in report 15 §5.

## A. Governance and scope

| # | Acceptance item | Status | Evidence |
| ---: | --- | --- | --- |
| 1 | Approved module hierarchy document is in the repository | **FAIL** | Not found (report 02 §1); 795-item hierarchy exists only as application data |
| 2 | Approved 18-phase roadmap with acceptance criteria exists | **FAIL** | Not found; phases inferred from in-app labels |
| 3 | Owner decisions recorded (hosting region, OIDC provider, branding assets) | **FAIL** | Open in plan section 16 |
| 4 | Product name consistent: Artify Financial Ecosystem | **PARTIAL** | Text updated; raster logos still read "NEXT GEN ERP SYSTEM"; seed company named "Future Generation Holding" (F-027) |

## B. Architecture

| # | Acceptance item | Status | Evidence |
| ---: | --- | --- | --- |
| 5 | Module registry covers every module in the hierarchy | **PASS** | `appRouting.test.tsx`; 17/17 runners |
| 6 | All 795 routes resolve and round-trip | **PASS** | C-04, C-06 |
| 7 | Frontend performance budget met | **PASS** | Initial JS 146.9 KB gzip vs 200 |
| 8 | Backend foundation (API, DB, migrations, OpenAPI) | **PARTIAL** | 7 routes, 10 tables; 2 resources only |
| 9 | Web application uses the API | **FAIL** | Only Finance repository seam, default mock, not deployed (F-010) |
| 10 | Shared master data (company, customer, supplier, item) | **FAIL** | Each module holds its own copy |
| 11 | Event/posting layer between modules | **FAIL** | None (report 06) |
| 12 | Background job / queue processing | **FAIL** | None |
| 13 | Architecture decisions recorded and matching reality | **PARTIAL** | ADR 0001 exists; router/form-kit/query deviations undecided (F-022) |

## C. Functional coverage

| # | Acceptance item | Status | Evidence |
| ---: | --- | --- | --- |
| 14 | Every hierarchy item has its own working screen | **FAIL** | 525 L4: 109 distinct screens; 416 show the parent screen (F-014) |
| 15 | Every hierarchy item implements its business function end to end | **FAIL** | 0 of 795 verified end to end (report 04) |
| 16 | No page crashes on any tab | **FAIL** | HR Employee Lifecycle: 2 tabs, 3 L4 routes (F-007) |
| 17 | No placeholder content on a delivered page | **PARTIAL** | 1 page with placeholder wording (03.05.01.04) |
| 18 | Arabic and RTL across all module screens | **FAIL** | Shell only (F-023) |

## D. Integration

| # | Acceptance item | Status | Evidence |
| ---: | --- | --- | --- |
| 19 | Procurement → Inventory → Finance (procure-to-pay) | **FAIL** | Report 06 flows 1–2 |
| 20 | Sales → Inventory → Finance (order-to-cash) | **FAIL** | Flows 3–4 |
| 21 | Banking ↔ Finance reconciliation and posting | **FAIL** | Flow 5 |
| 22 | HR payroll → Finance | **FAIL** | Flow 6 |
| 23 | Projects, Construction, Assets, Budgeting, Manufacturing, SCM links | **FAIL** | Flows 7–12 |
| 24 | Compliance and BI read real data | **FAIL** | Flows 13–14 |
| 25 | Company/branch context applies to every module | **FAIL** | Dashboard + 2 SM views only (F-011) |

## E. Financial integrity

| # | Acceptance item | Status | Evidence |
| ---: | --- | --- | --- |
| 26 | Unbalanced journal rejected | **FAIL** | Probe P1 |
| 27 | Posting to closed period rejected | **FAIL** | Probe P2 |
| 28 | Reversal instead of edit/delete | **FAIL** | Probe P6 |
| 29 | Base amount derived from rate; negative lines rejected | **FAIL** | Probes P4, P5 |
| 30 | Parent accounts roll up | **FAIL** | Probe P3 |
| 31 | Statements derive from the ledger; seed ledger balances | **PASS** | `financialStatements.test.ts` |
| 32 | Single posting under StrictMode | **PASS** | `financePosting.test.tsx` |
| 33 | Server ledger: gapless numbering, in-transaction audit (API) | **PASS** | API tests, CI PostgreSQL 16 |
| 34 | VAT (Oman 5%), AP/AR, bank, FX, depreciation, year-end proven by tests | **FAIL** | Not tested (report 07 §2) |

## F. Security

| # | Acceptance item | Status | Evidence |
| ---: | --- | --- | --- |
| 35 | User sign-in and sessions in the web app | **FAIL** | F-002 |
| 36 | Permissions enforced in the UI and API per module | **FAIL** | `requiredPermissions` never read |
| 37 | Least-privilege roles (no implicit all-permission admin) | **FAIL** | F-031 |
| 38 | Segregation of duties enforced in live workflows | **FAIL** | Library only (F-012) |
| 39 | Tenant isolation proven, row-level security | **FAIL** | F-015 |
| 40 | Audit trail for all financial/administrative changes | **PARTIAL** | Companies only (F-013) |
| 41 | Security headers (CSP, frame, nosniff, referrer) | **FAIL** | HSTS only (F-016) |
| 42 | Rate limiting and safe proxy trust | **FAIL** | F-017 |
| 43 | Dependencies free of critical/high advisories | **FAIL** | 2 critical, 3 high (F-018) |
| 44 | No secrets committed | **PASS** | Scan C-13 |
| 45 | Sensitive data not stored in browser storage | **FAIL** | 67 localStorage key families (F-025) |
| 46 | Independent penetration test completed | **FAIL** | Not done |

## G. AI

| # | Acceptance item | Status | Evidence |
| ---: | --- | --- | --- |
| 47 | Any AI feature calls a real model through a server | **FAIL** | None (report 08) |
| 48 | AI labels are truthful | **FAIL** | "Gemini QMS Core", "Gemini Flash 2.5" (F-008) |
| 49 | AI actions permission-checked, logged, cost-limited | **FAIL** | No framework |

## H. Testing and quality

| # | Acceptance item | Status | Evidence |
| ---: | --- | --- | --- |
| 50 | Typecheck, unit/component, build, size budget green | **PASS** | C-15 |
| 51 | Web end-to-end tests green | **PASS** | 11 passed; 12 skipped |
| 52 | API and domain tests green incl. PostgreSQL 16 | **PASS** | CI on `8debb6d` |
| 53 | Business-rule tests for every module | **FAIL** | Only Finance statements and posting-once |
| 54 | Every inner tab exercised by tests | **FAIL** | Smoke clicks `NN.NN` tabs only; HR defect passes CI |
| 55 | Visual regression baselines exist | **FAIL** | 12 tests skipped |
| 56 | Load and performance tests | **FAIL** | None |
| 57 | Cross-tenant and permission tests | **FAIL** | None |

## I. Deployment and operations

| # | Acceptance item | Status | Evidence |
| ---: | --- | --- | --- |
| 58 | Production builds the latest `main` | **FAIL** | Two newest deployments ERROR (F-001) |
| 59 | Production installs the same locked versions CI tests | **FAIL** | npm without lockfile vs bun.lock (F-009) |
| 60 | Staging environment | **FAIL** | None |
| 61 | Production API and database hosted | **FAIL** | None |
| 62 | Monitoring, error tracking, alerting | **FAIL** | None (F-019) |
| 63 | Backups with a tested restore | **FAIL** | None |
| 64 | Deployment gated on CI | **FAIL** | Not configured |
| 65 | Runbook, incident process, support model | **FAIL** | None |
| 66 | Data migration plan from legacy systems | **FAIL** | None |
| 67 | User training and handover material | **FAIL** | None |

## Totals

| Items | PASS | PARTIAL | FAIL |
| ---: | ---: | ---: | ---: |
| 67 | 10 | 5 | 52 |

**Verdict: the product does not meet its acceptance checklist.** 10 of 67 items pass (15%); the passes are the engineering foundations (routing, registry, build, budget, tests that exist, API ledger primitives, no committed secrets). Release requires every FAIL in sections D–I to be closed or formally accepted by the owner, with the evidence listed in report 12 and the sequence in report 13.


---

# 15 — Evidence and Verification Log

Audit date: 2026-12-14 · Commit audited: `8debb6d` (HEAD of `main`, pushed) · Working tree unchanged except the new files under `docs/audit/full-system/`.

## 1. Audit conduct

- **No source code, configuration, database, schema or production setting was changed.** Existing files were not deleted, renamed or overwritten. The only repository additions are the reports and `evidence/` in this folder.
- Temporary artefacts (a probe folder under the git-ignored `test-results/`, local preview servers on ports 4173/3111/3999) were created and removed; servers were stopped by process id. `dist/` was rebuilt (git-ignored).
- Vercel was accessed **read-only** (project, deployments, build events). No environment variables, secrets or credentials were read or printed. No penetration or destructive testing was performed.
- Scripts and raw results are kept in `evidence/` (section 6). The scripts contain absolute paths from the audit session (the `SP` scratchpad folder and `/home/user/Artify-Next-Gen-ERP`); adjust those, and the preview port, to re-run them.

## 2. Commands and checks

| ID | What was done | Result (summary) | Used by |
| --- | --- | --- | --- |
| C-01 | Searched the working tree, all branches, git history and deleted files for the module-hierarchy document, the 18-phase roadmap and acceptance criteria (by file name and content) | Not found; only a deleted AI-Studio README exists | 02, 14 |
| C-02 | Searched source for `phase:` labels and "Phase N" text | Every navigation node carries "Phase 2 — System Management" … "Phase 18 — Compliance, Risk & Audit"; top bar shows "Phase 1 Architecture Active" | 02 |
| C-03 | Bundled `erpHierarchy.ts` with esbuild and extracted the hierarchy (`evidence/scripts/hier.mjs`) | 795 items: 17 L1 / 124 L2 / 129 L3 / 525 L4; no duplicate ids or codes; child codes prefixed by parent | 04 |
| C-04 | Round-tripped every item through `routeUrl.ts` (path → state → path) | 795/795 | 04, 14 |
| C-05 | `npm run build` | Success | 10 |
| C-06 | Playwright crawl of all 795 routes on a local `vite preview` (`crawl.cjs`): page errors, error panel, placeholder wording, rendered text captured | 795 loaded; 0 page errors; 3 error-panel routes (HR 09.07.01.03/.04/.05); 1 placeholder-wording page (03.05.01.04) | 02–04, 12 |
| C-07 | Word-shingle Jaccard similarity of each L3/L4 page against its parent route (`analyze.mjs`) | L3: 115/129 same as parent; L4: 416/525 same, 109 distinct; 12 modules with no distinct L4 screen | 04, 12 |
| C-08 | Searched each item name in its module's UI source (`names.mjs`) | 304 exact, 218 strong, 3 weak, 0 none | 04 |
| C-09 | Tab sweep: opened all 124 areas, clicked every tab (`tabsweep.cjs`; 120 tab bars, 430 tabs) | One area crashes: HR Employee Lifecycle (tabs "Disciplinary Registry", "Separation & EOSB Gratuity") | 03, 10, 12 |
| C-10 | Targeted HR click test (`hrclick.cjs`) and source read of `EmployeeLifecycleView.tsx` (~414 `disc.warningLevel.replace`, ~469 `sep.status.replace`) | Disciplinary crash root cause confirmed (optional `warningLevel` absent in seed); separation crash cause unconfirmed | 12 (F-007) |
| C-11 | Six behavioural probes on the unmodified Finance store in a throwaway Vitest file (P1–P6), then deleted | Unbalanced voucher posted; closed-period posting accepted; no roll-up; caller base amount used; negative lines accepted; no reversal action. The probe file is not preserved (it lived under git-ignored `test-results/`); inputs and outputs are in report 07 §3 | 07, 12 |
| C-12 | Scans for AI use: `@google/genai`, `GoogleGenAI`, model endpoints, AI component source, `metadata.json` | 0 imports of the SDK; 7 UI-only AI experiences; no secrets | 08 |
| C-13 | Scans for secrets, `dangerouslySetInnerHTML`, `eval`/`new Function`, `localStorage` keys, `vercel.json` headers, API session/policy code | No secrets; one whitelisted `new Function`; 67 key families; no security headers in `vercel.json`; implicit admin role in `session.ts:72` | 09, 12 |
| C-14 | `bun audit` (`evidence/results/bun-audit.txt`) | 15 vulnerabilities: 2 critical, 3 high, 8 moderate, 2 low | 09, 12 |
| C-15 | `npm run lint`; `npm test`; `npm run lint:api`; `npm run test:api`; `npm run size` (`evidence/results/suites.txt`) | All pass: 18 files/95 tests; API 44/44 (3 files); domain 10/10; initial JS 146.9 KB gzip vs 200 | 10 |
| C-16 | `npm run e2e` (`evidence/results/e2e.txt`) | 11 passed, 12 skipped (no visual baselines) | 10 |
| C-17 | Import-graph resolver over the 243 TypeScript files in `src/modules`; resolved relative and `@/` imports; counted imports crossing module folders; searched for store hooks and data used outside their module | **0 cross-module edges** | 06, 12 |
| C-18 | Vercel MCP (read-only): `list_projects`, `list_deployments`, `list_deployment_events` for the failed builds; re-listed at the end of the audit | Production = `a80940c` (READY); `8ae74ef` and `8debb6d` ERROR with `EUNSUPPORTEDPROTOCOL … workspace:*`; install command `npm install` | 11, 12 |
| C-19 | Playwright crawl of 141 production routes (all L1 and L2) on https://erp.artifysols.com (`crawl-prod.cjs`) | 141 ok, 0 page errors, 0 error panels; A7/A12 markers present | 11 |
| C-20 | `curl -I` of the production site and of `/healthz`, `/openapi.json`; hash comparison of production vs local bundles | HSTS only; API paths return SPA HTML; asset hashes differ | 09, 11 |
| C-21 | Scoring (`score.mjs` → `evidence/results/scores.json`) from C-06–C-10 and code evidence | See report 03 and section 4 below | 02, 03, 01 |
| C-22 | GitHub Actions status for `8debb6d` | Both jobs green (web; API including PostgreSQL 16) | 10 |

## 3. Errors and corrections during the audit (for transparency)

- A shell cleanup loop that matched its own command line terminated the audit shell (exit 144); redone matching only `node` processes by id.
- The first tab-sweep detector mis-tested button types (`b.type` is never `submit` for untyped buttons); corrected to `getAttribute('type')` and the sweep re-run. Reported tab results are from the corrected run.
- `dist/` was rebuilt while a sweep ran; the HR crash found earlier was re-verified afterwards (C-10).
- A probe config could not resolve `@vitejs/plugin-react` from the scratchpad, so the probe ran from the git-ignored `test-results/audit-probe/`, then was removed.
- Starting a throwaway local PostgreSQL server was declined by the sandbox. The real-PostgreSQL evidence is CI's PostgreSQL 16 job on `8debb6d`, not a local run.
- During report writing, figures were cross-checked against the repository (file sizes, table list, budget, test counts); initial-bundle size is quoted as 146.9 KB gzip (the figure from the final `npm run size`).

## 4. Scoring method (assumptions disclosed)

No approved acceptance criteria exist, so weights are the auditor's assumption and are shown in report 03.

- **Production scope:** UI 25 + business logic 20 + backend 20 + database 15 + integration 10 + testing 10 points.
- **Prototype scope:** UI 50 + business logic 30 + testing 20 points.
- Item credit comes from the evidence tiers in report 04: A (distinct, named screen, loads) full UI credit; B (parent screen shows) partial; C weak; D crash zero; E (production-grade end to end) none exist.
- The two lenses are **reported separately and never combined**. The headline percentages (34.2% production scope, 62.3% prototype scope, item-weighted over 17 modules) are estimates of effort completed against an assumed scope, not a measure of release readiness.

## 5. Not verified / limits

| Area | Why |
| --- | --- |
| Approved requirements, acceptance criteria | Do not exist in any accessible source |
| Vercel environment variables, team access, DNS, runtime logs | Console access beyond read-only deployment queries not used |
| Real PostgreSQL run in this session | Sandbox declined a local server; CI evidence used |
| Business correctness of VAT, AP/AR, bank, FX, depreciation, payroll, MRP | No tests exist; not probed beyond the six Finance probes |
| Browser/device matrix | Chromium only |
| Load, soak, failover, backup restore | None exist to run |
| Authenticated and penetration testing | No accounts exist; out of audit scope |
| Quality of every L4 screen's data logic | Verified at UI level (tiers), not by transaction-level testing |

## 6. Evidence files in this folder

- `evidence/scripts/`: `hier.mjs` (C-03), `crawl.cjs` (C-06), `crawl-prod.cjs` (C-19), `analyze.mjs` (C-07), `names.mjs` (C-08), `tabsweep.cjs` (C-09), `hrclick.cjs` (C-10), `score.mjs` (C-21).
- `evidence/results/`: `crawl-summary.json`, `tabsweep.json`, `scores.json`, `store-metrics.json`, `bun-audit.txt`, `suites.txt`, `e2e.txt`.
- Large raw crawl dumps (about 2 MB) were not copied; they can be regenerated with the scripts.
- The 795-row hierarchy register and per-item evidence are in report 04.

