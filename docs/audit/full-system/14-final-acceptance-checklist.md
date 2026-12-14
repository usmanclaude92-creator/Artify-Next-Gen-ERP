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
