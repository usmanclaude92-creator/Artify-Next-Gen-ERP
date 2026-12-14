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
