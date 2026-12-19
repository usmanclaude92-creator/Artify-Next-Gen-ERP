# AFE Development Plan

Artify Financial Ecosystem (AFE): where the product stands, and the detailed plan for taking it from a front-end demo to a production ERP.

- **Live demo:** https://erp.artifysols.com (Vercel project `afe`, auto-deploys from `main`)
- **Status as of:** 2026-12-13, `main` at `69f012a`
- **Today:** a front-end prototype. All data is fictional seed data. There is no backend, database or authentication. Nine module stores save parts of their state to the browser's localStorage, so some edits survive a reload on the same browser; this is partial and differs by module.

Effort figures in this plan are planning estimates for sequencing and budgeting, not commitments. They assume the team in section 12 and should be re-estimated at the start of each phase.

---

## Contents

1. Current state
2. Completed work
3. Guiding principles
4. Target architecture
5. Core platform (shared by every module)
6. Phase A: front-end hardening
7. Phase B: platform foundation
8. Phase C: module rollout waves
9. Phase D: AI features
10. Phase E: integrations and Oman compliance
11. Phase F: production readiness and go-live
12. Team, timeline and milestones
13. Engineering practices
14. Risks
15. Open backlog (current code)
16. Decisions needed from the owner
17. Conventions to keep

---

## 1. Current state

| Area | State |
| --- | --- |
| Size | 17 modules, about 154k lines of TypeScript/TSX, 145 view components, about 550 store functions |
| Modules | Each has a `ModuleRunner`, a context store (`services/<module>Store.tsx`), types, views and seed data |
| Navigation | Module → Functional Area → Process → Transaction with shareable URLs (`/m/:module/...`), back/forward and deep links; Ctrl/Cmd+K search |
| Loading | Module runners are lazy-loaded with a branded loading state |
| Layout | Responsive shell: drawer sidebar below 1024px, collapsible sidebar on desktop |
| Theme | Paired light and dark styling everywhere; theme-aware chart chrome |
| Branding | Logo set rebuilt from the supplied sheet; `BrandLogo` and `BrandWatermark` components |
| Type safety | Real React types; `tsc --noEmit` passes |
| Tests | Vitest smoke tests render every module runner and open every tab (37 tests) |
| Deploy | Vercel, bun lockfile, production build passes |
| Persistence | Browser localStorage only, in 9 of 17 stores, partial and inconsistent; to be replaced by the API (Phase B and C) |

Module size (lines / views / store functions), used to size the rollout waves:

| Module | Lines | Views | Store fns |
| --- | --- | --- | --- |
| 01 System Management | 22.5k | 19 | 83 |
| 02 BI & Reporting | 7.4k | 27 | 17 |
| 03 Administration | 9.4k | 9 | 47 |
| 04 Banking & Treasury | 11.7k | 8 | 35 |
| 05 Procurement | 8.6k | 10 | 36 |
| 06 Sales & CRM | 7.8k | 9 | 37 |
| 07 Inventory & Warehouse | 7.2k | 8 | 25 |
| 08 Manufacturing | 6.5k | 7 | 16 |
| 09 HR | 8.2k | 8 | 45 |
| 10 Projects & Job Costing | 10.3k | 7 | 36 |
| 11 Budgeting | 5.7k | 5 | 18 |
| 12 Supply Chain | 6.8k | 6 | 19 |
| 13 Assets | 6.3k | 6 | 21 |
| 14 Quality | 6.4k | 6 | 20 |
| 15 Construction & Contracts | 6.4k | 8 | 15 |
| 16 Financial Accounting | 5.5k | 9 | 16 |
| 17 Compliance, Risk & Audit | 7.2k | 8 | 25 |

## 2. Completed work

### Foundation and quality
- Merged the audit branch into `main`; renamed the product to AFE.
- Lazy-loaded all module runners; removed unused dependencies.
- Shared toast and confirm dialogs (`src/components/common/Feedback.tsx`) replace browser `alert`/`confirm`.
- Seeded random generator (`src/utils/mockRandom.ts`) gives stable mock IDs.
- Vitest + jsdom + Testing Library smoke tests (`src/test/`).
- React type definitions installed and every resulting type error fixed. This exposed and fixed real bugs: financial statements using the wrong account classes and double-counting control accounts, and views reading fields or store functions that did not exist.
- Fixed runtime crashes in Procurement, Sales, Manufacturing, HR, Banking, Inventory, Assets, Quality, Construction and Projects.
- System Management create forms send complete, typed payloads.

### Layout, theme and branding
- Responsive shell with mobile drawer navigation.
- Light and dark styling for every module, page, modal and the sidebar.
- No grey panels in light theme; brand-indigo primary buttons; light outlined secondary buttons.
- Chart grid, axes and tooltips follow the theme (CSS variables in `src/index.css`).
- Brand assets in `public/brand/` (mark, light/dark lockups and wordmarks, app-icon tiles, favicons, social image).
- English/Arabic switch in the top bar (`src/i18n/`): the shell (sidebar, top bar, breadcrumbs, loading and error panels) and all 17 module names are translated; Arabic flips the page to right to left and is remembered (`artify_erp_locale`). Module screens are still English and stay left to right until each is translated.
- Top bar no longer squeezes the search box to nothing at 1280px (user name, AI label and shortcut hint show from 1536px).
- Accessibility pass: an axe scan of the dashboard, the AI page and every module page in both themes went from 731 critical/serious findings to none; across all 124 functional-area pages there are no critical findings and about 15 serious contrast edge cases left. About 1,200 form controls got accessible names from their visible labels, icon-only buttons got names, light-mode text colours were darkened to meet WCAG AA (palette tokens in `src/index.css`), keyboard focus is always visible, shared dialogs trap focus and close on Escape, top-bar menus close on Escape or an outside click, and animations respect reduced-motion settings.
- Performance budget: startup JavaScript cut from 299 KB to 145 KB gzipped by importing only the 83 navigation icons (not the whole icon library), splitting React and the chart library into long-lived vendor chunks, and loading System Management's 18 screens on demand. `npm run size` (also in CI) fails the build if startup JS passes 200 KB gzip, an app chunk passes 80 KB or a vendor chunk passes 130 KB. Fixed a module icon name that didn't exist (`Tool` → `Wrench`).
- Playwright end-to-end suite (`e2e/`, `npm run e2e`) in CI against the production build: navigation, back/forward and deep links, all 17 modules open without errors, theme and Arabic switches, an NCR create flow, Ctrl+K search, and an axe accessibility check in both themes.
- Backlog clean-up (A12, in progress): all ~190 hand-built module pop-ups now behave as dialogs (focus, Tab trap, Escape, focus return) through one `ModalA11yHost`; "Reset demo data" in the user menu clears saved module state; last raw OMR formatting fixed with a guard test; fixed double posting of journal vouchers and double stock deduction on stationery issue in development (StrictMode ran state updaters twice), with tests.

## 3. Guiding principles

1. **The general ledger is the spine.** Every module that moves money or value posts through one posting engine into one ledger. No module keeps its own private financial totals.
2. **Server is the source of truth.** Validation, approval limits, segregation of duties, period locks and numbering run on the server. The UI only reflects them.
3. **Posted means immutable.** Posted documents are never edited or deleted; corrections are reversals with an audit trail.
4. **Multi-entity from day one.** Group → company → branch, with every record scoped to a company. Retrofitting tenancy later is expensive.
5. **Ship in thin vertical slices.** Each wave delivers a module that works end-to-end (UI → API → database → reports), not a layer at a time.
6. **Keep the demo alive.** The current mock data becomes a seeded "demo tenant", so erp.artifysols.com keeps working throughout.
7. **Oman first, configurable later.** OMR, 5% VAT, Arabic, WPS and local rules are first-class, but rates, calendars and formats live in configuration.

## 4. Target architecture

### 4.1 Recommended stack (decision needed, see section 16)

| Layer | Recommendation | Why |
| --- | --- | --- |
| Web app | Existing React 19 + Vite + Tailwind 4 app | Keep the 154k lines already built |
| Routing | React Router (data routers) | URLs for every module, area, process and record |
| Forms and validation | react-hook-form + zod | Same zod schemas validate on client and server |
| Server state | TanStack Query | Caching, retries, optimistic updates; replaces in-memory stores gradually |
| API | TypeScript service (Fastify or NestJS) | ERP posting and approval logic needs real transactions and a service layer |
| Database | PostgreSQL 16 | Transactions, constraints, row-level security, JSONB for flexible fields |
| ORM / migrations | Drizzle or Prisma | Typed queries, versioned migrations |
| Auth | Managed OIDC provider (for example Supabase Auth, Auth0 or Keycloak) | MFA, SSO, password policies without building them |
| Files | S3-compatible object storage | Attachments, archived documents, exports |
| Background jobs | Postgres-backed queue (for example pg-boss or BullMQ with Redis) | Bank imports, report generation, notifications, recurring journals |
| Hosting | Web on Vercel; API and workers on a container host; managed Postgres | Long-running transactions and jobs do not fit serverless limits |
| Observability | Sentry + structured logs + OpenTelemetry traces | Errors, performance and audit of failures |

An alternative is a Supabase-centric build (Postgres + Auth + Storage + row-level security, with edge functions for logic). It is faster to start but harder to keep complex posting and approval rules in one place. The recommendation is a dedicated API, with Postgres and Auth possibly hosted on Supabase.

### 4.2 Repository layout

Move to a workspace monorepo so web, API and shared domain code version together:

```
apps/
  web/            # current React app (moved from repo root)
  api/            # HTTP API
  worker/         # background jobs
packages/
  domain/         # zod schemas, shared types, posting rules, money and date helpers
  db/             # schema, migrations, seeds (demo tenant from current mock data)
  ui/             # shared components (tables, forms, BrandLogo, Feedback)
docs/
  adr/            # architecture decision records
```

### 4.3 Request flow

```
Browser (React) ──HTTPS/JSON──▶ API ──▶ service layer ──▶ posting engine ──▶ PostgreSQL
      ▲                         │            │
      │                         │            └──▶ outbox ──▶ worker (emails, imports, reports)
      └──── TanStack Query ◀────┘ (auth via OIDC token, company scope from session)
```

### 4.4 Front-end data-access migration

Today each view calls `use<Module>Store()`. To swap mock data for the API one module at a time without rewriting views:

1. Keep each store hook's public shape.
2. Inside the store, route reads and writes through a module data adapter with two implementations: `mock` (current seed data) and `http` (API).
3. Switch a module to `http` when its API is ready; the demo tenant keeps `mock` available behind a flag.
4. Over time, replace store state with TanStack Query hooks per resource.

## 5. Core platform (shared by every module)

Built in Phase B, before any business module goes live.

| Capability | What it includes |
| --- | --- |
| Tenancy | Group, company, branch, cost centre; every row carries `company_id`; row-level security as a second safety net |
| Identity and access | Users, roles, permissions, approval limits, segregation-of-duties rules enforced in the API |
| Fiscal calendar | Fiscal years and periods; open/close/lock per period and per subledger |
| Currency | Currencies, daily FX rates, functional and reporting currency; **OMR held with 3 decimals (baisa)** |
| Chart of accounts | Account hierarchy, account classes, control accounts, dimensions (branch, cost centre, project) |
| Posting engine | Balanced double-entry journals, posting rules per document type, reversal, recurring journals |
| Document numbering | Configurable number series per company, document type and year |
| Workflow engine | Configurable approval chains, delegation, escalation and SLA timers |
| Audit log | Append-only record of create, update, approve, post and login events with before/after values |
| Attachments | Upload, version, link to any record, retention rules |
| Notifications | In-app, email; templates per event |
| Master data | Customers, suppliers, items, employees as shared masters with duplicate checks |
| Localisation | English and Arabic with right-to-left layout; date, number and currency formats |

## 6. Phase A: front-end hardening

**Goal:** a stable, routable, testable front end ready to plug into an API. No backend needed.
**Estimate:** about 4 weeks.

| # | Task | Details | Done when |
| --- | --- | --- | --- |
| A1 ✅ | URL routing | Map the 4-level hierarchy to `/m/:module/:area?/:process?/:txn?`; deep links, back/forward, open in new tab | Every page has a shareable URL; refresh keeps the page |
| A2 ✅ | Module registry | Replace the repeated per-module branches in `App.tsx` (about 1,850 lines) with a registry of lazy runners | `App.tsx` under 400 lines; adding a module is one registry entry |
| A3 ✅ | Error boundaries | One per module runner, with a friendly fallback and error reporting hook | A thrown error in one view does not blank the app |
| A4 ✅ (Finance pilot) | Data adapter seam | Add the `mock`/`http` adapter pattern (section 4.4) to two pilot stores (System Management, Finance) | Pilot stores read through the adapter with no UI change |
| A5 ✅ (kit + pilots) | Shared form and table kit | react-hook-form + zod form components; one data-table component with sorting, filtering, pagination and virtualised rows | New and refactored screens use the kit |
| A6 ✅ (money) | Money and dates | Central formatting helpers; OMR with 3 decimals; fix screens that show OMR with 2 decimals | Lint rule or test catches raw `toFixed` on money |
| A7 ✅ (shell) | Arabic and RTL groundwork | i18n library, string extraction for the shell and navigation, `dir="rtl"` layout check | Shell and sidebar render correctly in Arabic |
| A8 ✅ | Accessibility pass | Focus rings, keyboard navigation for tabs, menus and modals, contrast check in both themes | No critical issues in an automated axe scan of every module |
| A9 ✅ | Performance budget | Split the largest chunks, measure bundle per module | Initial JS under an agreed budget; no build size warnings |
| A10 ✅ (no screenshots yet) | Test expansion | Playwright end-to-end for navigation and key flows; screenshot tests in both themes | Runs in CI on every pull request |
| A11 ✅ | CI pipeline | GitHub Actions: lint, unit tests, build, Playwright; Vercel preview per pull request | `main` protected; merge needs green checks and a review |
| A12 | Backlog clean-up | Close the Priority 1 items in section 15 | Items checked off |

## 7. Phase B: platform foundation

**Goal:** the backend platform from section 5, with System Management as the first module running on real data.
**Estimate:** about 6–8 weeks. Depends on the stack decisions in section 16.

| # | Task | Details | Done when |
| --- | --- | --- | --- |
| B1 ✅ (partial) | Monorepo and environments | Workspace layout (section 4.2); dev, staging and production environments; secrets management | One command starts web, API, worker and a local Postgres |
| B2 ✅ | Database baseline | Migrations for tenancy, identity, calendar, currency, numbering, audit, attachments | Migrations run in CI against a fresh database |
| B3 ✅ (API side) | Authentication | OIDC sign-in, sessions, MFA enrolment, password policy, company switcher bound to the session | Users sign in with MFA; the session decides which companies they see |
| B4 ✅ (policy) | Authorisation | Roles, permissions, approval limits and SoD checks in the API; policy tests | A user cannot approve their own document or exceed their limit, even by calling the API directly |
| B5 ✅ | Audit log | Append-only table, written by the service layer for every state change | Every create, update, approve and post has an audit row with before/after values |
| B6 | Workflow engine | Approval chain definitions, delegation, escalation timers in the worker | Configurable chains replace the hard-coded demo approvals |
| B7 ✅ (typed client: `src/services/apiClient.ts`, types from `npm run api:types`) | API conventions | REST resource style, pagination, filtering, error format, idempotency keys for posting calls, OpenAPI document | Generated API docs; typed client used by the web app |
| B8 ✅ (companies, users, numbering, periods) | Demo tenant seeds | Convert current mock data into database seeds for a "Demo Holding" tenant | erp.artifysols.com can run on the database with the same demo content |
| B9 (started: companies and audit viewer API) | System Management on real data | Companies, branches, users, roles, SoD rules, fiscal periods, number series, notifications, integrations, audit viewer | Module 01 runs on the API with no mock data |
| B10 | Observability and backups | Sentry, logs, traces, uptime checks; automated daily backups with a tested restore | A restore drill succeeds on staging |

### Phase B status (first slice, December 2026)

Built and tested (`apps/api`, `packages/domain`, decisions in `docs/adr/0001-backend-stack.md`):

- **B1:** npm/bun workspaces; Fastify API; `docker-compose.yml` for local PostgreSQL; embedded PostgreSQL (`pglite://`) for zero-install runs and tests; CI job that runs the API tests on both the embedded database and PostgreSQL 16. Not done: moving the web app to `apps/web`, the worker process, staging/production environments.
- **B2:** migrations for tenants, users, companies, memberships (roles and approval limits), currencies (13 seeded), fiscal periods, gapless number series, audit log, idempotency keys, attachments.
- **B3:** OIDC token verification (any provider), MFA requirement, user lookup and account status, company switcher bound to the session (`X-Company-Id` checked against memberships). Not done: the web sign-in screen, MFA enrolment and password policy (these belong to the identity provider).
- **B4:** approval and segregation-of-duties policy in `packages/domain` (same company, permission, not your own document, exact decimal limit check) with tests. It is wired into a route when the first approvable document lands (Phase C wave 1).
- **B5:** append-only `audit_log` enforced by database triggers; written in the same transaction as each change, with before/after values and request id.
- **B7:** problem+json errors, cursor pagination, idempotency keys, request ids, OpenAPI 3.1 generated from route definitions (`/openapi.json`).
- **B8/B9 slice:** "Demo Holding" seed (4 companies, 7 people with roles and limits, number series, FY2026 periods); `/v1/me`, `/v1/companies` (list, create, rename/status) and `/v1/audit-log`.

**Wave 1 started (T-16a, December 2026):** the general ledger core is on the server for the demo company HOLD-01: chart of accounts, journals and lines in PostgreSQL, posting rules enforced by the API and again by database triggers, immutable posted journals corrected only by reversal, trial balance, row-level security; the web General Ledger screen posts through it in http mode. Then (same month) reports (T-16c) and, with defaults the owner delegated (D-31 to D-39), period close/reopen/lock and year-end, exchange rates and foreign-currency postings, VAT tax codes, chart maintenance and dimensions, approval before posting, recurring journals and FX revaluation (T-16b, d-h). Not yet: intercompany matching and elimination, statutory reserve, screens for the API-only functions. Plan: `docs/adr/0005-t16-finance-on-the-database-plan.md`.

Still to do in Phase B: web sign-in and typed client, `http` repositories for System Management, the rest of module 01 (users, roles, workflow, integrations, security), workflow engine and worker (B6), observability and backups (B10), moving the web app into `apps/web`.

Local run: `DATABASE_URL=pglite://./.data/dev AUTH_DEV_SECRET=<32+ chars> npm run api:seed && npm run api:dev`, then `npm run dev-token -w @artify/api -- demo-cfo` for a token.

## 8. Phase C: module rollout waves

Each wave delivers working modules end-to-end: database schema, API, posting rules, UI switched to the `http` adapter, reports, tests and demo seeds.

**Definition of done for every module**
- All store functions for the module are backed by API endpoints; no mock data in the `http` path.
- Every financial document posts through the posting engine and balances.
- Approval, SoD and period-lock rules are enforced on the server.
- Unit tests for domain rules, API integration tests against Postgres, Playwright tests for the main flows.
- Works in both themes and in Arabic RTL.
- Audit rows are written for every state change.
- Demo tenant seeds updated.

### Wave 1: Financial Accounting core (module 16)
**Estimate:** about 6 weeks. **Depends on:** Phase B.
- Chart of accounts with dimensions; opening balances import.
- Journal vouchers: draft, approve, post, reverse; recurring journals.
- Period close checklist and period locks per subledger.
- Trial balance, general ledger inquiry, account statements.
- IFRS financial statements (balance sheet, P&L, cash flow) generated from the ledger.
- Intercompany transactions and FX revaluation.
- **Acceptance:** trial balance always balances; financial statements reconcile to the ledger to the baisa; a posted journal cannot be changed, only reversed.

### Wave 2: Procure-to-Pay (modules 05 Procurement + 16 AP + 07 receipts)
**Estimate:** about 6 weeks. **Depends on:** Wave 1.
- Suppliers (master data with duplicate checks), purchase requisitions, RFQs, quotations and comparison, purchase orders.
- Goods receipt notes and service entry sheets.
- Supplier invoices with 3-way match (PO, receipt, invoice) and tolerance rules.
- Input VAT capture; AP aging; payment proposals handed to Treasury.
- Purchase returns and debit notes.
- **Acceptance:** an invoice that fails 3-way match cannot be posted without an authorised override; AP subledger reconciles to the AP control account.
- **Status (2026-12-15):** T-17a, the server slice, is built (ADR 0006, defaults D-40 to D-55): suppliers, purchase orders with one approval, goods receipts through GR/IR, three-way match with override, AP open items, reconciliation and posting events. T-17c adds purchase requisitions with one approval and whole conversion into a draft PO (D-56 to D-59). T-17d adds purchase returns against posted receipts and supplier credit notes and our debit notes against posted invoices, with negative AP items (D-60 to D-67; 05.08 on the API in http mode). T-17e adds service lines confirmed by receipt (three-way matching kept), receipt inspection before posting and closing issued orders once GR/IR is cleared, with short-close and closed orders final (D-68 to D-75). T-17f adds foreign-currency orders, receipts and invoices with the FX difference on the invoice and one AP control account per currency (D-76 to D-84). T-17g adds AP aging and a read-only payment proposal for Treasury (D-85 to D-88). RFQs and payments are not built. T-17b, the web screens, is built: in http mode Procurement 05.05 to 05.07 and the Finance AP sub-ledger read from and post to the API; the other procurement screens show demo data read-only; demo mode is unchanged.

### Wave 3: Order-to-Cash (modules 06 Sales & CRM + 16 AR)
**Estimate:** about 5 weeks. **Depends on:** Wave 1.
- Leads, customers, opportunities, activities.
- Quotations with pricing and approval, sales orders, delivery notes.
- Customer invoices with 5% output VAT, credit notes, credit limits and holds.
- Receipts allocation, AR aging, dunning.
- **Acceptance:** AR subledger reconciles to the AR control account; credit-limit holds are enforced on the server.
- **Status (2026-12-15):** T-18a, the server slice, is built (ADR 0007, defaults D-89 to D-99): customers with credit limits and manual holds, sales orders with the server's credit check and credit-hold release by approval (database backstop), delivery notes with quantities only, customer invoices from deliveries or for services posted to AR 1020 with output VAT from tax codes and gap-free numbers allocated at posting, AR open items, AR reconciliation and the AR control lock. T-18b puts Sales 06.02, 06.06, 06.07 and Finance 16.03 on the API in http mode (D-100). T-18c adds customer receipts, their allocation and AR aging (D-101 to D-105). T-18d adds customer credit notes and returned goods (D-106 to D-110). T-18e adds quotations with one approval and conversion into an order (D-111 to D-115). T-18f adds dunning, the overdue credit hold and customer statements (D-116 to D-119). T-18g puts CRM on the server: leads, opportunities with the pipeline, and activities, with no ledger effect (D-120 to D-123). T-18h adds sales to customers kept in a foreign currency: priced in their currency, credit-checked and approved in OMR, invoiced at the invoice-date rate into an AR account per currency, revalued by the system and reconciled per currency; receipts and credit notes stay OMR only until the owner sets realised-FX rules (D-124 to D-128). Demo mode is unchanged.

### Wave 4: Banking & Treasury (module 04)
**Estimate:** about 5 weeks. **Depends on:** Waves 2 and 3.
- Bank and cash accounts, payments (single and batch), receipts, petty cash with imprest.
- Bank statement import (MT940/CSV) and rule-based reconciliation.
- Post-dated cheque register with maturity alerts.
- Credit facilities, guarantees and letters of credit.
- 13-week cash-flow forecast built from AP, AR, payroll and project schedules.
- **Acceptance:** a bank statement imports and auto-matches; unmatched items are listed; reconciled balances match the ledger.
- **Status (2026-12-16):** assessed in ADR 0008. T-19a is built (defaults D-129 to D-138): bank accounts linked to one GL account each, which becomes a BANK control account that only payments and receipts post to; signatories with limits; supplier payments entered, approved within limit and released by a signatory (three different people), posted once Dr AP control Cr bank with gap-free PAY numbers; partial payments, credit notes netted, duplicates and held invoices refused, reversal reopens the items; OMR only. T-19b is built (D-139 to D-147): statements imported as MT940 or CSV and checked against the previous closing balance, matching by rules or by hand at exact sums, reconciliation as at the statement date prepared by one person and signed off by another. T-19c is built (D-148 to D-157): payment runs built from the proposal and approved and released as a whole within limits on the run total, supplier bank details verified by a second person, transfers or cheques (gap-free cheque numbers, a cheque register), pain.001 or CSV payment files for download with only their hash kept. T-19d is built (D-158 to D-167): transfers between own accounts released by a signatory of the source account, bank charges, interest and other receipts booked by hand or from a statement line and posted by a second person, cash accounts and a read-only cash position. T-19e is built (D-168 to D-177): petty cash funds on cash accounts with one custodian, vouchers entered by the custodian and posted by someone else, replenishment as one transfer for exactly the posted vouchers, and cash counts signed off by a second person with differences posted to a chosen account. T-19f is built (D-178 to D-187): a register of post-dated cheques received from customers (off the ledger until deposited as a customer receipt, cleared by hand, or bounced with the receipt reversed and the customer put on credit hold, even when the deposit is already matched), and supplier cheques dated after today issued as post-dated leaves and posted only on or after their date. T-19g is built (D-188 to D-197), records only: bank facilities with limits, utilisation and headroom; bank guarantees and import letters of credit approved once by someone else within limit and the facility's headroom, issued with the bank's reference, amended through a new approval and ended by release, expiry, claim or closure; LC drawings within amount plus tolerance; an expiring list. Nothing posts to the ledger. T-19h is built (D-198 to D-207), computed only: a 13-week cash-flow forecast from the book balances, AP items by due date (held ones left out), approved payments by date, AR items by due date (overdue ones left out) and held cheques, each week traceable to its documents, with what is left out totalled and negative weeks flagged. T-19i is built (D-208 to D-217, migrations 0050-0051): a payment to a supplier and a receipt from a customer kept in a foreign currency through a base-currency account, with the bank leg at the rate of the payment date, the control account cleared at the booked base value (carrying amounts stored per allocation) and the realised exchange difference to the FX account. T-19j is built (D-218 to D-221, web only): module 04 shows the server panels in http mode (accounts, cash position, payments, receivables, reconciliation, petty cash, forecast, transfers, facilities) and no demo data.

**Milestone M3 (MVP):** after Wave 4 the core finance suite (GL, P2P, O2C, Treasury) runs on real data and is ready for a pilot customer.

### Wave 5: Inventory, Warehouse & Supply Chain (modules 07 + 12)
**Estimate:** about 6 weeks. **Depends on:** Wave 2.
- Item master, units of measure and conversions, warehouses and bins.
- Stock movements (receipts, issues, transfers, adjustments), batches, serials, expiry (FEFO).
- Valuation (FIFO and moving average) posting to inventory and COGS accounts.
- Cycle counts, reorder points, reservations.
- Demand and supply planning, logistics and import/export documents.
- **Acceptance:** stock valuation report reconciles to inventory control accounts.

### Wave 6: Projects & Construction (modules 10 + 15)
**Estimate:** about 8 weeks. **Depends on:** Waves 1–5.
- Project master, WBS phases and activities, budgets and baselines.
- Job costing from AP, inventory issues, timesheets and journals.
- BOQ management, rate analysis, site diaries.
- FIDIC contract administration: interim payment certificates, retention, advances and recovery, variations and claims, bonds and guarantees, contract closeout.
- Earned value (CPI, SPI) and project profitability.
- **Acceptance:** project cost reports reconcile to ledger postings by project dimension; IPC amounts, retention and VAT calculate correctly for sample contracts.

### Wave 7: Assets & Budgeting (modules 13 + 11)
**Estimate:** about 5 weeks. **Depends on:** Wave 1.
- Fixed asset register, capitalisation from AP and CWIP projects, transfers.
- Depreciation runs (IAS 16), revaluation, impairment (IAS 36), disposals.
- Budget structures, operating and capital budgets, versions, budget control on commitments.
- **Acceptance:** depreciation posts to the ledger per period; purchase orders over budget are blocked or routed for approval per policy.

### Wave 8: Human Resources & Payroll (module 09)
**Estimate:** about 8 weeks. **Depends on:** Phase B, Wave 1.
- Employee master and documents, recruitment, onboarding, attendance and leave.
- Payroll with allowances, deductions, loans and advances.
- Oman-specific rules (validate with a local advisor): Wage Protection System (WPS) salary file, social insurance contributions, end-of-service benefits, Omanisation reporting.
- Payroll journal posting; payslips.
- **Acceptance:** a payroll run produces a valid WPS file and balanced payroll journals; personal data access is restricted by role.

### Wave 9: Manufacturing & Quality (modules 08 + 14)
**Estimate:** about 6 weeks. **Depends on:** Wave 5.
- Bills of materials, routings, work centres, MPS/MRP.
- Work orders, material issues, production receipts, scrap, WIP and variance posting.
- Quality standards, inspection plans and results, non-conformance and CAPA, supplier quality scores.
- **Acceptance:** a work order consumes stock, produces finished goods and posts WIP and variances correctly.

### Wave 10: Compliance, BI & Administration (modules 17 + 02 + 03)
**Estimate:** about 6 weeks. **Depends on:** all earlier waves for data.
- Compliance: regulatory obligations register, VAT return workpapers from the ledger, internal controls testing, risk register and heatmap, internal and external audit workpapers, fraud analytics (for example Benford's law on journal amounts).
- BI: KPI definitions on real data, dashboards, saved reports, scheduled exports. Consider a read replica or reporting views so analytics do not load the transactional database.
- Administration: correspondence, document management with check-in/check-out and versions, meetings, tasks, travel and fleet.
- **Acceptance:** dashboards show live figures that match the source modules; a VAT return draft ties to output and input VAT accounts.

### Wave order rationale
Finance first because every other module posts into it. Procure-to-Pay and Order-to-Cash next because they generate most transactions and test the posting engine hardest. Treasury closes the cash loop and completes an MVP that can be sold. Inventory unlocks Projects, Manufacturing and accurate costing. Reporting-heavy modules come last because they need data from everything else.

## 9. Phase D: AI features

**Runs alongside Phase C once a module has real data. Estimate:** about 1–2 weeks per feature.

| Step | Feature | Notes |
| --- | --- | --- |
| D1 | AI gateway in the API | All Gemini calls go through the server; `GEMINI_API_KEY` never reaches the browser; per-user rate limits and logging |
| D2 | Read-only assistant | AI Command Center answers questions over the user's permitted data (respecting company and role scope) |
| D3 | Explain and summarise | "Explain this variance", "summarise this contract", "why did this invoice fail matching" |
| D4 | Drafting | Draft journal vouchers, purchase requisitions or emails for the user to review; never post automatically |
| D5 | Anomaly detection | Duplicate invoices, unusual journal entries, Benford's law checks, early-payment discounts |
| D6 | Module copilots | Replace the current copilot UI shells module by module |

Guardrails: every AI action is logged in the audit trail; AI can draft but a human approves; no customer data is used to train models; prompts and outputs are reviewed for data leakage between companies.

## 10. Phase E: integrations and Oman compliance

| Integration | Scope | Notes |
| --- | --- | --- |
| Banks | MT940 statement import, payment file export (bank-specific formats) | Start with the pilot customer's banks |
| VAT | Return workpapers and export in the format the Oman Tax Authority accepts | Validate with a tax advisor; follow any e-invoicing requirements as they come into force |
| Payroll | WPS salary file, social insurance reporting | Validate formats with the pilot customer's bank and advisor |
| Email and messaging | SMTP or a transactional email provider; optional SMS | Notification templates from Phase B |
| Documents | Object storage, virus scanning, retention rules | Linked to the attachments service |
| Identity | SSO with the customer's identity provider (Azure AD / Entra ID, Google Workspace) | Through the OIDC provider |
| Data import/export | CSV and Excel templates for masters and opening balances | Needed for every customer onboarding |
| Public API and webhooks | Documented API for customer integrations | After the internal API is stable |

Data protection: design for Oman's Personal Data Protection Law (Royal Decree 6/2022), including consent, access requests and data residency. Confirm hosting region requirements with the first customers.

## 11. Phase F: production readiness and go-live

**Estimate:** about 4 weeks before the first customer go-live, then ongoing.

| Area | Tasks |
| --- | --- |
| Security | Threat model; OWASP ASVS level 2 review; dependency and container scanning; penetration test by a third party; tenant-isolation tests |
| Performance | Load test with realistic volumes (for example 1M journal lines, 200 concurrent users); database indexes; query budgets |
| Reliability | Backups with tested restores; recovery time and recovery point targets agreed and tested; incident runbooks |
| Operations | Staging mirrors production; database migrations run automatically on deploy with rollback plans; feature flags |
| Support | In-app help, admin guide, user guides per module, onboarding checklist, support channel and SLA |
| Data migration | Import tools and a rehearsed cut-over for the pilot customer: masters, opening balances, open documents |
| Go-live | Parallel run for one period; sign-off on trial balance and subledger reconciliations |

## 12. Team, timeline and milestones

### Suggested team
| Role | Count | Focus |
| --- | --- | --- |
| Tech lead / architect | 1 | Architecture, posting engine, code review |
| Backend engineers | 2–3 | API, database, workers, integrations |
| Frontend engineers | 2 | Routing, data adapters, forms, module screens |
| QA / test automation | 1 | Playwright, integration tests, release testing |
| Product owner with accounting knowledge | 1 | Requirements, acceptance, Oman rules |
| DevOps (part-time) | 0.5 | Environments, CI/CD, observability |
| UI/UX designer (part-time) | 0.5 | Forms, Arabic RTL, accessibility |

### Timeline (planning estimate)
With the team above and some waves running in parallel after Wave 4:

| Milestone | Contents | Indicative timing |
| --- | --- | --- |
| M0 | Decisions in section 16 made; Phase A started | Month 0 |
| M1 | Phase A complete: routed, tested, CI in place | End of month 1 |
| M2 | Phase B complete: platform and System Management on real data | Month 3 |
| M3 | **MVP**: Waves 1–4 (Finance, P2P, O2C, Treasury) | Month 6–7 |
| M4 | Pilot customer live on MVP (Phases E and F for the pilot scope) | Month 8 |
| M5 | Waves 5–7 (Inventory/SCM, Projects/Construction, Assets/Budgeting) | Month 11–12 |
| M6 | Waves 8–9 (HR/Payroll, Manufacturing/Quality) | Month 14–15 |
| M7 | Wave 10 (Compliance, BI, Administration) and AI copilots across modules | Month 16–18 |

The full suite is roughly 12–18 months of work for this team; the MVP is roughly 6–8 months. A smaller team stretches these figures proportionally.

## 13. Engineering practices

| Practice | Standard |
| --- | --- |
| Branching | `main` protected; short-lived feature branches; pull requests with at least one review and green CI |
| Commits | Conventional commit messages (`feat:`, `fix:`, `chore:`, `docs:`) |
| Decisions | Architecture decision records in `docs/adr/` for every significant choice |
| Testing | Domain rules: unit tests with high coverage. API: integration tests against a real Postgres. UI: Playwright for main flows and screenshot tests in both themes |
| Code quality | TypeScript strict; ESLint and Prettier; no `any` in new code |
| Releases | Versioned releases with changelog; staging sign-off before production |
| Environments | Local, preview (per pull request), staging, production; production data never copied to lower environments without masking |
| Secrets | Stored in the hosting platform's secret manager; never in the repo or client bundle |
| Documentation | `CLAUDE.md` for working in the codebase, this plan for direction, API reference generated from OpenAPI |

## 14. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Scope: 17 modules is a very large surface | Delays, thin quality everywhere | Sell and launch the MVP (Waves 1–4) first; keep later modules as demo-only until their wave |
| Accounting correctness | Wrong financial statements erode trust | Posting engine built and tested first; reconciliation tests per subledger; accountant sign-off per wave |
| Oman regulatory detail (VAT, WPS, social insurance, PDPL) | Non-compliance | Local tax and legal advisor review; keep rules configurable; follow regulator updates |
| Front-end built against mock shapes | API mismatch, rework | Shared zod schemas in `packages/domain`; data adapter seam; module-by-module switch |
| Performance with real volumes | Slow screens | Server-side pagination, indexes, virtualised tables, reporting views or replica for BI |
| Multi-tenant data leakage | Severe security incident | Company scope enforced in the service layer and by row-level security; automated isolation tests |
| AI features leaking data or acting wrongly | Security and trust issues | Server-side gateway, scoped data access, human approval for any write |
| Key-person dependency | Stalls | ADRs, code review, pairing on the posting engine and workflow engine |

## 15. Open backlog (current code)

### Priority 1: correctness
- [x] Verify every System Management create form end-to-end in the browser (fixed the modal footer, group-membership feedback and user list ordering).
- [x] Tighten store functions that accept `Partial<...>` payloads: Assets `postRevaluation` and `postImpairment`, Quality `addNcr` and `addCapa`, Manufacturing `createWorkOrder`. (Also added the missing "Launch 8D CAPA" modal.)
- [x] Remove `any` from stores, module runners and shared types (246 → about 40 usages). Remaining: local form initial-state casts in some views and generic row handling in the BI report engine.
- [x] Cross-check Financial Statements (16.10) against the seed ledger: the ledger did not balance and the balance sheet, P&L opex lines and cash flow were partly hardcoded. Fixed the seed, moved statement maths into `services/financialStatements.ts` with tests.
- [x] Central money helper (`src/utils/money.ts`); OMR shown with 3 decimals in all local formatters, every explicit "OMR …" display and the whole Financial Accounting module.
- [x] Guard test (`src/test/moneyFormatting.test.ts`) fails on raw `toFixed`/`toLocaleString` on any `*OMR` field; the last 12 were converted.
- [x] Amounts shown next to a currency code now use `formatMoney`/`formatAmount` (about 330 cells in Projects, Budgeting, Assets, Construction, HR, SCM) so each currency gets its own decimals. Not converted on purpose: counts, quantities and compact forms such as `1.2M`; a few cells with no currency in scope (SCM import/export duty, Construction earned value, Finance FX exposure) need the data model to carry a currency first.
- [x] "Reset demo data" action clears all saved module state (user menu). Decision: keep the partial persistence until the API exists (removing it would change behaviour for anyone using the demo); revisit when a module moves to the `http` repository.
- [x] State updaters that logged audit events, updated the ledger or other state are now pure (10 System Management actions, Projects delete, SCM shipment status, Assets work-order completion); `src/test/pureUpdaters.test.ts` guards the pattern and `smAudit.test.tsx` checks one audit entry per action.

### Priority 2: UI polish
- [x] Projects (10) and Budgeting (11) headers wrap their titles into a narrow column.
- [ ] Replace the logo artwork with an AFE-branded vector (SVG) source; current logos are raster and read "NEXT GEN ERP SYSTEM".
- [x] Screenshot tests (`e2e/screenshots.spec.ts`: 5 pages x 2 themes, Arabic and phone dashboards). Skipped until baselines exist; run the "Update screenshots" workflow once from the Actions tab to create them (they must come from the CI runner so fonts match).
- [x] Accessibility pass (focus, keyboard, contrast).
- [x] Module pop-ups: Escape, focus trap and focus return for all of them (`ModalA11yHost`).
- [x] Axe leftovers: heading order and missing `h1` fixed (`HeadingOutlineHost`; an axe scan of all 124 area pages in light theme shows only 3 contrast notes, since fixed), empty Quality audit headings fixed, pulsing text badges made static.

### Priority 3: maintainability
- [x] Module registry to shrink `App.tsx` (Phase A, task A2): 1,857 → about 400 lines.
- [ ] Move remaining seed data out of store files into `data/`.
- [ ] Interaction tests for create, approve and post flows.

## 16. Decisions needed from the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | Backend approach | Dedicated TypeScript API with PostgreSQL (section 4.1) |
| 2 | Database and hosting provider, and data region | Managed Postgres in a region that meets customer and PDPL requirements |
| 3 | Authentication provider | Managed OIDC provider with MFA and SSO |
| 4 | MVP scope and pilot customer | Waves 1–4 (Finance, P2P, O2C, Treasury) with one pilot customer |
| 5 | Team size and budget | Section 12 team, or adjust the timeline |
| 6 | Arabic and RTL timing | Groundwork in Phase A; full translation before the first customer go-live |
| 7 | Branding | Provide an AFE vector logo; decide whether primary buttons stay brand indigo or follow each module's accent colour |
| 8 | Demo site | Keep erp.artifysols.com as a public demo on seeded data, separate from customer environments |

## 17. Conventions to keep

- Per-module structure: `ModuleRunner` + `services/<module>Store.tsx` + `types/` + `components/<area>/` + `data/`.
- Register new module runners in `src/navigation/moduleRegistry.ts` (one entry); navigate only through `navigateTo`/`onNavigate` so the URL stays in sync.
- Every colour class has a light and a dark variant; check both themes before pushing.
- Use `BrandLogo` and `BrandWatermark` for branding; never repeat a watermark artwork on one page.
- Use `notify` and `confirmAction` from `Feedback.tsx` for user feedback.
- Use `mockRandom` instead of `Math.random` in seed data.
- Seed data stays fictional; never commit real customer, employee or financial data, or secrets.
- Quality gate before every push: `npm run lint`, `npm test`, `npm run build`.
