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
