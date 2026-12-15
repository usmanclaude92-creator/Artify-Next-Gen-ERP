# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project purpose

Artify Financial Ecosystem, short name AFE (formerly "Artify Next Gen ERP") is a front-end prototype/demo of a full enterprise ERP suite — 17 modules covering Finance, Procurement, Sales/CRM, Inventory, Manufacturing, HR, Projects, Budgeting, SCM, Assets, Quality, Construction & Contracts (FIDIC/BOQ), Business Intelligence, Administration, Banking & Treasury, System Management, and Compliance/Risk/Audit (Oman regulatory focus: VAT, COSO/SoD, 5C audit workpapers, Benford's Law fraud analytics). It was scaffolded in Google AI Studio (see `metadata.json`). All data is mocked — there is no backend, database, or auth. Seed data loads into each module's in-memory store; some stores (Administration, Banking, Compliance, HR, Manufacturing, Procurement, Projects, Sales/CRM, System Management) also write parts of their state to browser `localStorage` under `artify_*` keys and read some of it back on load, so edits can survive a reload in the same browser. This persistence is partial and inconsistent between modules. The theme preference is stored as `artify_erp_theme` and the language (English/Arabic) as `artify_erp_locale`.

Live demo: https://erp.artifysols.com (Vercel project `afe`, auto-deploys from `main`; Vercel and CI both install with `bun install --frozen-lockfile` from `bun.lock`, see "Dependencies and lockfile" below). Status, backlog and the roadmap to production are in `docs/DEVELOPMENT_PLAN.md`. The documentation index, with evidence levels (verified, proposed, decision needed), the module hierarchy, phase and task tracking, acceptance criteria and the owner decisions register, is `docs/README.md`.

## Commands

```bash
bun install --frozen-lockfile  # install exactly what bun.lock records (CI and Vercel); fails if package.json and bun.lock disagree
bun add <pkg> | bun remove <pkg> | bun update <pkg>  # change dependencies; commit package.json and bun.lock together
npm run dev      # vite dev server on port 3000
npm run build    # vite production build
npm run preview  # preview a production build
npm run lint     # tsc --noEmit (typecheck; React types are installed, so it checks JSX and store hooks)
npm run size     # performance budget check on dist/ (run after build)
npm run e2e      # Playwright end-to-end tests (e2e/) against a fresh production build
npm test         # vitest run (jsdom + Testing Library)
npm run lint:api # typecheck apps/api and packages/domain
npm run test:api # API and domain tests (embedded PostgreSQL; set TEST_DATABASE_URL to use a real server)
npm run api:dev  # start the API (needs DATABASE_URL and AUTH_DEV_SECRET, see apps/api/.env.example)
npm run clean    # rm -rf dist server.js
```

Dependencies are managed with Bun; the scripts above are only invoked through `npm run` (they run the same with `bun run`).

Tests live in `src/test/`: `modules.smoke.test.tsx` renders every module runner and clicks every `NN.NN` tab; `appRouting.test.tsx` and `routeUrl.test.ts` cover deep links, back/forward and the URL mapping; `financialStatements.test.ts` checks the finance seed ledger and statements; `i18n.test.tsx` covers the English/Arabic switch; `a11y.test.tsx` covers dialog and menu keyboard behaviour; plus unit tests for money formatting, the error boundary and the seeded RNG. End-to-end tests live in `e2e/` (Playwright, `playwright.config.ts`, served by `vite preview`): navigation and deep links, every module opening without an error, theme and Arabic switches, an NCR create flow, pop-up dialog behaviour, the demo-data reset, Ctrl+K search, an axe check (no critical/serious findings in either theme), and visual baselines (`e2e/screenshots.spec.ts`, skipped until baselines exist; generate or refresh them with the "Update screenshots" GitHub workflow, never from a local machine, because fonts differ). The correctness gate for any change is `npm run lint`, `npm test` and `npm run build` all passing, plus `npm run e2e` for UI changes. `@playwright/test` is pinned to the version whose Chromium is pre-installed in the cloud container; keep it exact. GitHub Actions (`.github/workflows/ci.yml`) runs the same three steps, then `npm run size` and the Playwright suite, after a frozen `bun install`, on every push to `main` and every pull request; a second job typechecks and tests the API and domain package (embedded database and PostgreSQL 16) and builds the API bundle.

## Dependencies and lockfile

- **Bun is the package manager and `bun.lock` is the only, authoritative lockfile.** Never run `npm install`, `yarn` or `pnpm`, and never commit `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml` or `bun.lockb`.
- **Keep the lockfile in sync:** change dependencies with `bun add`, `bun remove` or `bun update`, and commit `package.json` and `bun.lock` in the same commit. `bun install --frozen-lockfile` (used by CI and Vercel) fails when they differ.
- **Vercel:** `vercel.json` sets `"installCommand": "bun install --frozen-lockfile"`; it is the version-controlled source of truth for the install step and applies to every deployment. Keep the rest of `vercel.json` (the SPA rewrite) intact. Vercel picks its own Bun version (1.3.14 at the last deployment, visible in the build log line `bun install v...`); CI pins the same version in `bun-version` (`ci.yml`, `update-screenshots.yml`). If a Vercel build log shows a different Bun version, update those pins and confirm `bun install --frozen-lockfile` still leaves `bun.lock` unchanged.
- Write workspace dependencies as `"*"` (resolved by both bun and npm); `workspace:*` is rejected by npm.
- Run `bun audit` before and after changing dependencies; the repo is at 0 advisories. `package.json` `overrides` pins `esbuild` to `^0.28.2` to clear GHSA-67mh-4wv8-2f99 (drizzle-kit's `@esbuild-kit` pins 0.18; drizzle-kit has no fixed stable release yet). Keep the override flat: a nested override raises `lockfileVersion` to 3, which Vercel's Bun 1.3.14 cannot read. Remove it when drizzle-kit drops `@esbuild-kit`. After any lockfile change, confirm `bun install --frozen-lockfile` leaves `bun.lock` unchanged with the pinned Bun (`npx bun@1.3.14`).

## Backend (Phase B, in progress)

`apps/api` (Fastify + zod + Drizzle, PostgreSQL) and `packages/domain` (decimal maths, approval/SoD policy, numbering) are workspaces (declared in the root `package.json`, installed with Bun) next to the web app, which stays at the repository root (the root `tsconfig.json` excludes `apps` and `packages`; each workspace has its own strict tsconfig and vitest config). Decisions and rules are in `docs/adr/0001-backend-stack.md`. Do not name a root folder `api/` (Vercel would treat it as serverless functions).

- Money is a decimal string end to end; compare with `compareDecimal` from `@artify/domain`, never as numbers.
- Every change writes an `audit_log` row in the same transaction (`writeAudit`); the table is append-only (database triggers). Document numbers come from `allocateNumber` inside the posting transaction.
- Define routes with `defineRoute` (`src/route.ts`): the same definition validates input, runs the handler and produces `/openapi.json`. POSTs that create or post take `idempotent: true`. Add routes to `allRoutes` in `src/app.ts`.
- Authorisation is decided from database state, never from token claims; use `decideApproval` / `can` from `@artify/domain`.
- Schema changes: edit `src/db/schema.ts`, run `npx drizzle-kit generate --name=<change>` in `apps/api`, commit the SQL; use `--custom` for hand-written SQL (triggers, reference data).
- Tests use `startHarness()` (`src/test/harness.ts`): the whole API on an in-memory PostgreSQL with the demo tenant. CI also runs them on PostgreSQL 16.
- `AUTH_DEV_SECRET` and `dev-token` are for local development and tests only; the config refuses them in production. Never commit real secrets or connection strings.

## Architecture

**Stack:** React 19 + TypeScript 5.9 + Vite 8 (Rolldown) + Vitest 5 + Tailwind CSS 4 (`@tailwindcss/vite` plugin, no `tailwind.config`), on Node 24 (CI and Vercel) with Bun as the package manager. No router library — navigation is a small hand-rolled router (route state synced to the URL with the History API). No AI SDK is installed (`@google/genai` was removed in T-05) and the app makes no AI calls. Every AI feature (AI Command Center, `*AIAssistantModal` / `*AICopilotModal`, AI insight panels, AI scores) is a simulation, scripted or computed from the sample data. Label each one with `SimulatedBadge` / `SimulatedAiNotice` (`src/components/common/SimulatedAI.tsx`) or the text "Demo · simulated", and never describe it as powered by Gemini or another live model; `src/test/aiLabels.test.tsx` enforces this.

**Entry point:** `index.html` → `src/main.tsx` → `LocaleProvider` (`src/i18n/LocaleContext.tsx`) → `ThemeProvider` (`src/context/ThemeContext.tsx`, class-based dark mode, persisted to `localStorage['artify_erp_theme']`) → `src/App.tsx`. `main.tsx` also mounts `FeedbackHost` for toasts and confirm dialogs.

**Navigation model (4 levels):** Module → Functional Area → Process → Transaction, typed in `src/types/erp.ts` (`ERPModule` → `ERPFunctionalArea` → `ERPProcess` → `ERPTransaction`) and driven entirely by static data in `src/navigation/data/modules_01_05.ts`, `modules_06_10.ts`, `modules_11_17.ts`, aggregated by `src/navigation/erpHierarchy.ts` into `ERP_MODULES` plus a flattened `ERP_SEARCH_INDEX` (powers the Ctrl/Cmd+K global search modal). Current route is a plain `ERPRouteState` object (`{ view, moduleId?, functionalAreaId?, processId?, transactionId? }`) held in `App.tsx` state and mirrored in the URL by `src/navigation/routeUrl.ts`: `/` dashboard, `/ai` AI Command Center, `/m/:module/:area/:process/:transaction` (ids from the navigation data). `App.tsx` reads the URL on load, `navigateTo` pushes history entries, and a `popstate` listener handles back/forward; unknown ids fall back to the deepest valid level. `vercel.json` rewrites all paths to `index.html` so deep links work in production. Always navigate through `navigateTo`/`onNavigate`, never by setting `window.location`.

**Module runner registry:** `src/navigation/moduleRegistry.ts` maps each module id to its lazily-loaded `*ModuleRunner` (`MODULE_RUNNERS`) with a shared `ModuleRunnerProps` type. `App.tsx` (`renderHierarchyView`) renders the registered runner at all four levels (module, functional area, process, transaction), keyed by level so moving between levels remounts it, and falls back to the generic `ModuleLandingView`/`FunctionalAreaView`/`ProcessView`/`PlaceholderPageView` for modules without one. To add a module runner, add one entry to `MODULE_RUNNERS`; `src/test/appRouting.test.tsx` fails if a module in the navigation data has no runner.

**Per-module structure** (`src/modules/<module>/`), consistent across all 17 modules:
- `<Module>ModuleRunner.tsx` — module entry point / section switcher, reads its store via the module's hook.
- `services/<module>Store.tsx` — React Context provider + `use<Module>Store()` hook holding all mock state and business logic (e.g. `FinanceProvider` / `useFinanceStore`). This is the module's only source of truth; there is no shared global store.
- `types/` (`index.ts` or `<module>Types.ts`) — module-local type definitions.
- `components/<functional-area>/<Name>View.tsx` — one view component per functional area/process.
- `data/` — seed/mock data (e.g. `mockAdministrationData.ts`, `initialData.ts`) consumed by the store on init.
- `index.tsx` (some modules only) — barrel re-export, not an alternate entry point.

New modules or features should follow this same shape rather than introducing a new state-management approach.

**Data access (repositories):** a module's store gets its data from a repository (`services/<module>Repository.ts`) rather than importing seed data directly. The repository interface has a `mock` implementation (fictional seed data from the module's `data/` folder) and an `http` implementation; `src/services/dataSource.ts` picks one from `VITE_DATA_SOURCE` / `VITE_API_BASE_URL` (default `mock`). In mock mode the store starts with the seed synchronously (no UI change); in http mode it starts empty, loads a snapshot and exposes `dataStatus` (`ready` / `loading` / `error`). Finance is the pilot (`financeRepository.ts`, `data/initialFinanceData.ts`); move other modules to the same pattern when they get an API. System Management (Module 01) loads companies through `systemManagementRepository.ts` in http mode (T-13a): only code, name, country, currency and status come from the API, the other screen fields are empty placeholders, the audit trail is also read from `/v1/audit-log` (T-13c; no IP address or user agent, and no local invented rows in API mode), API data is never written to `localStorage`, and the other 42 collections are still local demo data (plan: `docs/adr/0003-module-01-on-the-api-plan.md`). Views keep calling `use<Module>Store()` only.

**Icons:** referenced by lucide-react export name as a plain string in navigation data (`icon: 'BookOpen'`) and rendered via `IconRenderer` (`src/components/common/IconRenderer.tsx`), which looks the name up in `NAV_ICONS` (`navIcons.ts`, explicit imports so the icon library stays tree-shaken) with a `Folder` fallback. When adding an `icon` field, use the exact lucide-react component name and add it to `navIcons.ts`; `src/test/navIcons.test.ts` fails otherwise. Never `import * as Icons from 'lucide-react'`.

**Bundle size:** `vite.config.ts` splits `react-vendor` and `charts` (recharts/d3) chunks with `build.rolldownOptions.output.codeSplitting.groups` (Vite 8; the old Rollup `manualChunks` function is deprecated and without the groups the initial bundle roughly doubles); module runners are lazy. `scripts/check-bundle-size.mjs` (`npm run size`) enforces the budget; if a module chunk grows past it, lazy-load its heavy views (see `SystemManagementModuleRunner.tsx`).

**Shared helpers** (`src/components/common/`, `src/utils/`, `src/hooks/`):
- `Feedback.tsx` — `notify(...)` toasts and `await confirmAction(...)` dialogs. Use these, never `alert`/`confirm`.
- `money.ts` — `formatOMR`, `formatMoney(amount, currency)`, `formatAmount`. OMR (and BHD/KWD/JOD) show 3 decimals, other currencies 2. Use these for every money display instead of `toLocaleString()`/`toFixed()`: `formatMoney(value, currency)` for "CUR 1,234.50", `formatAmount(value, currency)` when the code is shown separately. `src/test/moneyFormatting.test.ts` fails on raw formatting of `*OMR` fields and of `{currency} {x.toLocaleString()}` pairs; compact forms like `(v / 1e6).toFixed(1)M` are fine.
- `mockRandom.ts` — seeded RNG for seed data and mock IDs. Use it instead of `Math.random` so data stays stable across reloads and tests.
- `BrandLogo.tsx` — variants `mark` (colour "A" glyph, both themes), `wordmark`, `lockup`, `tile` (these three swap light/dark artwork with the theme). Assets live in `public/brand/`.
- `BrandWatermark.tsx` — faint branding inside hero/header panels. The parent needs `relative overflow-hidden isolate`; the watermark sits behind content (`-z-10`). Use a different `variant` for each panel on the same page.
- `DataTable.tsx` — shared table with search, sortable columns (numeric-aware), filters, pagination, column toggle, CSV export and batch actions. Use it for list screens instead of hand-built `<table>`s.
- `FormModal.tsx` — standard modal form (title, body, Cancel/Save footer; omit `onSubmit` when the body has its own buttons). `StatusBadge.tsx` — status pill.
- `FormField.tsx` — `TextField`, `SelectField`, `TextAreaField` (label, required marker, hint, error, aria wiring) and `requiredErrors()` for simple required-field validation.
- `ErrorBoundary.tsx` — wraps the routed view in `App.tsx`; a crashing view shows a recovery panel and resets on navigation.
- `useMediaQuery.ts` — drives the responsive shell (drawer sidebar below 1024px).
- `useDialogFocus.ts` — `useDialogFocus(isOpen, ref, onClose)` for any modal: Escape closes, focus moves in and is trapped, focus returns to the opener. `FormModal`, `PermissionsModal` and the confirm dialog use it.
- `ModalA11yHost.tsx` — mounted once in `App.tsx`; retrofits the ~190 hand-built `fixed inset-0` pop-ups with `role="dialog"`, a name from their heading, focus handling and Escape (it presses their Close/Cancel button). Give a pop-up a Close (`aria-label="Close"`) or Cancel button so Escape works; new pop-ups should use `FormModal`.
- `HeadingOutlineHost.tsx` — mounted once in `App.tsx`; sets `aria-level` on any heading that would skip a level (an `h3` straight under the `h1`), so the outline is valid without touching styles. Still use the right heading tag in new screens.
- `src/utils/demoData.ts` — `resetDemoData()` clears every `artify_*` localStorage key except theme and language; behind "Reset demo data" in the top-bar user menu. New persisted state must use an `artify_` key so the reset covers it.
- `src/i18n/` — `LocaleProvider` / `useLocale()` (`t(key, vars)`, `moduleName(id, fallback)`, `dir`). English and Arabic strings live in `messages.ts` (Arabic must have every English key; a test checks). Locale is stored as `artify_erp_locale` and sets `<html lang dir>`. Only the shell is translated; `<main>` is forced `dir="ltr"` until module screens are translated. In shell code use logical classes (`ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`, `border-s`/`border-e`, `text-start`) instead of left/right, flip directional icons with `rtl:rotate-180` or `rtl:-scale-x-100`, and give English data shown inside Arabic UI `dir="auto"`.

**Theming:** class-based dark mode via `@variant dark` in `src/index.css`. Every colour class needs a light value and a `dark:` twin. Light theme uses light panels (no dark cards, no `bg-slate-900/10`-style grey tints); primary buttons are `bg-indigo-600 hover:bg-indigo-700 text-white` in both themes; secondary buttons are white/outlined in light and `dark:bg-slate-800` in dark. Recharts grid lines, axes and tooltips are themed by CSS variables in `src/index.css` (`--chart-*`); don't hardcode grid/axis/tooltip colours in charts, and pick series colours that are visible on both backgrounds.

**Accessibility:** every `input`/`select`/`textarea` needs an accessible name (a wrapping `<label>`, `htmlFor`/`id`, or `aria-label` matching the visible label); icon-only buttons need `aria-label`; dialogs need `role="dialog"`, `aria-modal` and a label. Text colours must pass WCAG AA (4.5:1): on light tinted backgrounds (`bg-*-50`, `bg-*-100`, `bg-*-500/10`) use `text-*-700` (`text-*-800` on `/20` tints); don't put plain `text-slate-400` on light backgrounds (use `text-slate-500 dark:text-slate-400`). Several 600 shades and slate-500 are darkened in the `@theme` block of `src/index.css` to make this hold; don't remove it.

**Path alias:** `@/*` resolves to the repo root (configured in both `tsconfig.json` and `vite.config.ts`) — prefer it for cross-module imports.

**`vite.config.ts` HMR/watch guard:** file watching and HMR are conditionally disabled via `DISABLE_HMR` for the AI Studio agent-edit environment — do not remove this, even though it's not otherwise commented on beyond the inline note.

## Coding rules

- Match the existing per-module structure (`ModuleRunner` + `services/<module>Store.tsx` + `types/` + `components/<area>/`) — don't invent a parallel pattern for a single module.
- Keep mock data and business logic inside the module's store/`data/` files, not inside view components.
- Register any new module runner in `src/navigation/moduleRegistry.ts`; don't add per-module branches to `App.tsx`.
- Use the `@/` alias for root-relative imports.
- Check new or changed UI in both light and dark themes and at mobile width.
- Keep state updaters pure: don't call other setters, `notify`, audit logging or ledger updates inside a `setX(prev => ...)` callback (`src/test/pureUpdaters.test.ts` fails on it). React runs updaters twice in StrictMode, which doubled ledger postings and stock deductions before. Read the current value from state, do the side effect once, then call the setter.
- Finance postings go through `src/modules/finance/services/financeValidation.ts` (`prepareJournalEntry`: balanced in the base currency, open fiscal period containing the posting date, active posting accounts only, base amounts derived from rates, no negative or two-sided lines) and `financeLedger.ts` (`applyLinesToChart` rolls movements up to control and header accounts; `buildReversalEntry`). The store's `addJournalEntry`, `postJournalEntry`, `reverseJournalEntry` and the system postings return a `PostingResult`: check `result.ok === false` (the web tsconfig is not strict, so `!result.ok` does not narrow) and show `describeRefusal(result.errors)` with `notify(..., 'error')`. A posted voucher is never edited or deleted; reverse it. Do not write `journalEntries` or the chart of accounts directly.
- Keep store functions typed with full payload types (`Omit<T, 'id' | ...>`), not `Partial<...>` or `any`, so view/store mismatches fail `tsc` instead of crashing at runtime.

## Security rules

- Security headers (CSP with `frame-ancestors 'none'`, nosniff, referrer, permissions, COOP, HSTS) live in `vercel.json` and are explained in `docs/security/security-headers.md`. The CSP has no `'unsafe-inline'` or `'unsafe-eval'`: never use `eval`/`new Function`, inline `<script>`/`<style>` in `index.html`, or `fetch`/WebSocket outside `src/services/dataSource.ts`; when the app needs a new remote origin (an API, Supabase, images), add that exact origin to the matching CSP directive in `vercel.json` and to `src/test/securityPolicy.ts` in the same commit. Check a deployment with `npm run check:headers -- <url>`.
- Tenant isolation (T-09): every signed-in handler gets `db` from `withRls` (restricted `afe_app` role plus the server-authorised tenant and companies); use that handle, not a closed-over connection. Add every new table to the RLS migration, `RLS_TABLES`, the grants and `rls.test.ts`; never build SQL from request data. See `docs/security/tenant-isolation-rls.md`. The migration is not applied to Supabase without owner approval.
- Finance ledger (T-16a): `gl_accounts`, `journal_entries`, `journal_lines` (RLS tables 12-14). Post only through `apps/api/src/finance/ledger.ts` (rules from `prepareJournalLines` / `checkPostingPeriod` in `@artify/domain`); the database refuses any change to a posted journal or its lines, unbalanced postings, postings outside an open period of the same company and a second reversal (migration 0008), even if the API is bypassed. Correct a posted journal with `POST /v1/finance/journals/:id/reverse`. Reports (T-16c): `GET /v1/finance/statements` and `/accounts/:id/ledger` use `computeStatementTotals` (`@artify/domain`), which must stay equal to the web's `computeFinancialStatements` (`src/test/statementsParity.test.ts`). In http mode the web store's `createJournal`/`postJournal`/`reverseJournal`, `lockFiscalPeriod`, `updateCurrencyRate` and `triggerYearEndClosing` call the API; the other Finance posting actions refuse. Configuration (T-16b, d-h, defaults D-31 to D-39): RLS tables 15-19 (`finance_dimensions`, `finance_settings`, `exchange_rates`, `tax_codes`, `recurring_journals`); system postings (year-end, FX revaluation, reversals) go through `postSystemJournal`/`postReversal` in `ledger.ts`; posting above the poster's approval limit needs an approved `approval_requests` row (`submitJournal`); periods change only through `apps/api/src/finance/periods.ts` (order rules in `@artify/domain` `checkPeriodTransition`; a LOCKED period never reopens, migration 0011). Plan and defaults: `docs/adr/0005-t16-finance-on-the-database-plan.md`.
- Approvals (T-14): `POST/GET /v1/approvals` and `/:id/approve|reject|cancel` decide on every call from database state with `decideApproval` (same company, APPROVE permission, never your own request, within your limit); one level only, no chains or delegation until the owner defines them; `approval_requests` is the 11th RLS table; see `docs/security/approval-workflow.md`.
- Operations (T-11): `GET /readyz` is the readiness probe (200 or 503 with no detail); `npm run verify-restore -w @artify/api` is a read-only integrity check to run against every restored copy (update `EXPECTED_TABLES` in `apps/api/src/ops/verifyRestore.ts` when a table is added). Backups, recovery, retention and alerting are audit and proposal only: see `docs/operations/`; no backup exists for any hosted database and the retention, RPO/RTO and alert decisions are open (D-15 to D-24). Never restore over production without the owner's written approval.
- API rate limiting and trusted proxies (T-10): per-IP and per-user limits are on by default and `TRUST_PROXY` defaults to trusting nobody; see `docs/security/api-rate-limiting.md`. Set `TRUST_PROXY` to the real hop count before deploying behind a proxy; never `true` in production.
- Company context (T-08): modules get `companyId`/`branchId` from `ModuleRunnerProps`; a repository must take a `RepositoryScope` and send it with `scopeHeaders` (`X-Company-Id`); reload and clear data when the company changes. Never trust a company id from the browser on the server: the API checks membership.
- Authentication is described in `docs/security/authentication.md`. Demo mode (default) has no sign-in and its persona switcher grants nothing; real Supabase sign-in is opt-in (`VITE_AUTH_MODE`) and fails closed. Never decide permissions in the browser: the API decides from its database (`requirePermission`, `can`, `decideApproval`). Tokens: never trust `user_metadata`, never accept `anon`/`service_role` tokens, never put a service-role key in a `VITE_` variable. Enabling real sign-in needs the Supabase and API origins in the CSP `connect-src`.
- `.env*` is gitignored except `.env.example` — never commit real values for `APP_URL` or any key.
- There is no AI key in the app. If real AI calls are added later, route them through a server context (never hardcode a key or ship one in the browser bundle), add the API origin to the CSP `connect-src` in `vercel.json`, and drop the "Demo · simulated" label only from features that really call a model.
- All financial/HR/customer data currently in the codebase is fictional seed data for the demo. Don't add real customer, employee, or financial data to mock/data files.

## Token-saving rules

- The three `src/navigation/data/modules_*.ts` files (~1000+ lines each) are long and highly repetitive. Don't read them in full — use `Grep` for the specific module id you need, or read a small representative slice, then generalize the pattern.
- Module store files (e.g. `financeStore.tsx`, ~1000 lines) are mostly large mock-data literals (chart of accounts, etc.) followed by a small amount of actual logic near the bottom — grep for the function/hook you need rather than reading the whole file.
- Don't re-read a file immediately after editing it to "confirm" the change.

## Scope discipline

Modify only the files needed for the current task. Do not refactor unrelated modules or reformat untouched files as a side effect of an unrelated change.
