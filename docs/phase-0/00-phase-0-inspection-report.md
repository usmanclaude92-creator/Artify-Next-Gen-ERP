# Phase 0 — Repository Inspection and Stabilisation Report

Artify Financial Ecosystem (AFE) · Inspection date 2026-12-14 · Commit inspected `dfcbf29` (`main`) · Status: **inspection only, awaiting owner approval. No Phase 1 work has started.**

What was changed during this phase: only the new files in `docs/phase-0/`. No source, configuration, dependency, environment variable, DNS, hosting or database setting was changed. A temporary probe folder under the git-ignored `test-results/` was created and removed. The fixes for T-01 and T-03 were made earlier in this session (commit `26086a7`, at the owner's request) and are verified here, not repeated.

Raw evidence is in `docs/phase-0/evidence/` (test baseline output, finance probes and results, a read-only SQL checklist for Supabase). The audit baseline is `docs/audit/full-system/00-complete-audit-report.md`.

---

## 1. Executive summary

1. **Supabase is not connected to AFE.** The repository has no Supabase client, no `supabase/` folder, no Supabase environment variable and no database URL anywhere (`git grep -i supabase` finds only two comments and the plan document). The Vercel project `afe` has **zero** environment variables. The team's Supabase integration (Free plan) is attached to two *other* Vercel projects, `hcm` and `cas`. There is **no AFE database, no RLS, no Auth configuration and no storage** to inspect. Item 5 of the brief (Supabase audit) is therefore **NOT VERIFIED for AFE**, and I need the Supabase project reference and your instruction before I look at any project (section 4, decision E1). I did not touch `hcm` or `cas`.
2. **Test baseline is green.** Typecheck, 100 web tests, 44 API tests, 10 domain tests, build, bundle budget and 11 end-to-end tests pass; 12 visual end-to-end tests are skipped (no baselines). The dependency audit **fails: 15 known vulnerabilities** (2 critical, 3 high). No test failures exist before any change.
3. **Audit tasks, current status:** T-01 **PARTIAL** (the build is fixed and READY; the install still runs `npm install` with no lockfile although the repository uses bun), T-02 **FAIL** (all six financial probes still reproduce), T-03 **PASS**, T-04 **FAIL**, T-05 **FAIL**, T-06 **PARTIAL**.
4. **Financial integrity remains the critical issue.** The Finance store posts unbalanced vouchers, posts into hard-closed periods, applies caller-supplied base amounts, accepts negative lines and has no reversal. The data is fictional and browser-only today, but nothing should be built on this store until it is corrected (and re-implemented server-side in Phase B).
5. **The Supabase-Auth plan is feasible but needs two changes in the API**, found by reading the code against Supabase's token documentation: the API's multi-factor check reads the `amr` claim as a list of strings, whereas Supabase sends objects and signals MFA with `aal2`, so every Supabase token would be rejected in production; and production verification supports JWKS only, so the Supabase project must use asymmetric signing keys (section 6).
6. **The existing data model is a sound seed for multi-tenancy but incomplete:** tenants, companies and memberships exist; **branches do not**; isolation is application-level (`tenant_id` filters), with no RLS. If the migrations were applied as-is to a Supabase project they would land in the `public` schema, which Supabase exposes through its Data API, so RLS or a private schema must come first (section 4).
7. **Hosting design needs an owner decision:** ADR 0001 and the plan assume the API runs on a container host. With Vercel fixed, the API must run as a Vercel Function (a second Vercel project rooted at `apps/api`) or similar. Nothing is deployed for the API today.

## 2. Existing architecture (verified)

| Area | Finding | Evidence |
| --- | --- | --- |
| Web | React 19, TypeScript, Vite 6, Tailwind 4 single-page app at the repository root; hand-rolled History-API router; one React-context store per module | `package.json`, `src/navigation/routeUrl.ts`, `src/modules/*/services/*Store.tsx` |
| Modules | 17 modules, 795 hierarchy routes (17/124/129/525), all load; module runners are lazy | audit report 04; `src/navigation/moduleRegistry.ts` |
| Genuinely functional vs mock | **All 17 modules run on in-browser mock data.** 9 also persist parts of it to `localStorage`. Only Finance has a repository seam (`mock` default, `http` unused). The only server-backed capability is the new API (companies, audit log), which no screen calls | audit reports 02, 03, 06; `src/services/dataSource.ts`; 0 cross-module imports |
| API | Fastify 5 + zod 4 + Drizzle; 7 routes (`/healthz`, `/openapi.json`, `/v1/me`, `/v1/companies` ×3, `/v1/audit-log`); problem+json, idempotency keys, cursor paging, OpenAPI from route definitions | `apps/api/src/*` |
| Domain package | Exact decimal compare, approval/SoD policy, gapless numbering | `packages/domain/src/*` |
| Database code | 10 tables, 3 migrations, append-only audit log (triggers); runs on `pg` (PostgreSQL) or PGlite (tests, zero-install). **Not deployed anywhere** | `apps/api/src/db/schema.ts`, `apps/api/drizzle/*` |
| AI | No model calls; `@google/genai` listed and unused | audit report 08 |
| CI | GitHub Actions: web job (bun frozen install, typecheck, tests, build, size, Playwright) and API job (embedded database and PostgreSQL 16, bundle) | `.github/workflows/ci.yml` |

## 3. Existing Vercel configuration (verified read-only)

| Item | Finding | Evidence |
| --- | --- | --- |
| Project | `afe`, framework `vite`, Node `24.x` | Vercel API |
| Production URL | https://erp.artifysols.com (alias of the latest production deployment); also `afe-usman-claude92.vercel.app` | `get_deployment` |
| `vercel.json` | Only a rewrite of every path to `/index.html`. **No `headers`, no `installCommand`, no `buildCommand`** | `vercel.json` |
| Build command | Framework default (`vite build`); output `dist` | build log, `vercel.json` |
| Install command | **`npm install`** (build log: `Running "install" command: npm install`) | deployments `5G9iQ…`, `8K2Wd…` |
| Package manager and lockfile | Repository has **`bun.lock` only**; CI installs with `bun install --frozen-lockfile`. Vercel installs with npm and no lockfile, so versions drift (Vercel resolved vite 6.4.6; `bun.lock` pins 6.4.3). Why Vercel does not use bun is **not visible through the API** (project setting override or detection) | logs; `bun.lock`; `npm view vite@^6 version` |
| Workspace dependency | `apps/api` now depends on `@artify/domain` as `"*"`; npm and bun both resolve it (verified on a clean copy and by READY deployments) | commit `26086a7` |
| Environment variables | **None** on the project (`envs: []`, 0 hidden production variables) | `filter_project_envs` |
| Deployments | `26086a7` and `dfcbf29` READY; earlier `8ae74ef`, `8debb6d`, `4ca7342` ERROR (the `workspace:*` failure) | `list_deployments` |
| Preview deployments | **None have ever been created** (all pushes are to `main`); preview behaviour is **NOT VERIFIED** | `list_deployments target=preview` → 0 |
| Protection | SSO protection on all non-custom domains; custom domain public; password protection off | `get_project` |
| Production headers | `strict-transport-security` only (no CSP, frame, nosniff, referrer policy) | `curl -I` |
| Plan | **Not exposed** by the API. Whether the team is Hobby or Pro is NOT VERIFIED; this matters for commercial use and function limits (decision E4) | `get_team` |
| Integrations in the team | Supabase (external, Free plan) attached to `hcm` and `cas`; Prisma Postgres marketplace integration (Free), no projects selected. None on `afe` | `list_integration_configurations` |

## 4. Existing Supabase architecture

**Result: nothing exists for AFE.**

| Brief item | Status | Evidence |
| --- | --- | --- |
| Database connection approach | NOT FOUND. The API reads `DATABASE_URL` (a PostgreSQL URL or `pglite://…`); no value is configured anywhere for production | `apps/api/src/config.ts`; Vercel envs empty |
| Supabase client configuration | NOT FOUND (`@supabase/supabase-js` is not a dependency) | `package.json`, `git grep` |
| Existing tables, migrations, roles, RLS, indexes | NOT FOUND in any AFE Supabase project. In the repository: 10 tables, 3 Drizzle migrations, 9 secondary indexes, 2 triggers; **no RLS, no policies, no roles, no grants** | `apps/api/drizzle/*.sql` (no `ENABLE ROW LEVEL SECURITY`, `CREATE POLICY`, `GRANT`) |
| Authentication configuration | NOT FOUND for AFE. The API verifies any OIDC token via JWKS | `apps/api/src/auth.ts` |
| Storage | NOT FOUND (`attachments` table only stores metadata) | `schema.ts` |
| Supabase MCP inspection | **Not performed**: the tools need a project id that AFE does not have, and their notebook feature writes to the project. A read-only SQL checklist is provided for you to run or approve (`evidence/supabase-readonly-inspection.sql`) | — |

**Can the *designed* database support the stated requirements?** (assessed on the repository schema, not on a live database)

| Requirement | Current support | Gap |
| --- | --- | --- |
| Multiple tenants | `tenants`; `tenant_id` on `users`, `companies`, `audit_log`, `attachments`, `idempotency_keys` | Child tables rely on company → tenant; no cross-tenant tests |
| Multiple companies per tenant | `companies` (unique per tenant code), base currency, status | — |
| Multiple branches per company | **None** | Add `branches` (company-scoped) and a branch dimension on documents |
| Tenant-level isolation | Application filters in every query | **No RLS**; no database role separation; isolation depends on every query being right (F-015) |
| Role-based permissions | `memberships.roles` + tested policy library (`can`, `decideApproval`); decided from database state | Tenant admin gets an implicit all-permission `admin` role (`session.ts:72`, `policy.ts:11`, F-031); web app enforces nothing |
| Financial transaction integrity | `numeric(18,3)` money, gapless numbering, idempotency keys, transactions, append-only audit | **No ledger tables yet** (journal, accounts, postings); period status exists but is not enforced |
| Audit trails | `audit_log` written in the same transaction; update/delete/truncate rejected by triggers | Covers companies only |

**Supabase-specific risks to design for (from Supabase documentation; verify against the real project):**

1. **Data API exposure.** Supabase exposes the `public` schema through its REST/GraphQL Data API. Drizzle creates tables in `public`. Applying the baseline there without RLS would let the `anon`/`authenticated` roles reach them. Use a dedicated non-exposed schema and/or enable RLS with no permissive policies (the API connects as a privileged role) before any real table is created.
2. **Connections from Vercel Functions.** Use the Supabase pooler (transaction mode) for the API, a small pool size, and a direct or session connection for migrations. The current code uses `pg` `Pool` and no session-level features (no advisory locks, `LISTEN` or `SET LOCAL`; checked by `grep`), so it is compatible in principle.
3. **Free plan limits.** Free projects are paused after one week of inactivity and include no automatic backups ([Supabase pricing](https://supabase.com/pricing)). Acceptable for fictional data; not for real accounting data.

## 5. Current database and migration status

| Item | Status |
| --- | --- |
| Migrations | `0000_baseline` (10 tables, 9 secondary indexes), `0001_audit_log_append_only` (function + 2 triggers), `0002_currency_reference_data` (13 currencies) |
| Where applied | Embedded database in tests, CI PostgreSQL 16 service, local development only. **Never applied to any hosted database** |
| Runner | Drizzle migrator (`npm run api:migrate`, or `AUTO_MIGRATE=true`) |
| Non-destructive | Yes; no destructive migration exists |
| Drift risk if Supabase CLI migrations are also used | High: use one migration tool (Drizzle) as the single source |

## 6. Authentication and security status

| Area | Status | Evidence |
| --- | --- | --- |
| Web sign-in | **None**; persona switcher is cosmetic; `requiredPermissions` never enforced | audit F-002 |
| API token verification | OIDC via JWKS in production (`OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI`); HS256 dev token only outside production | `auth.ts`, `config.ts` |
| **Supabase Auth compatibility** | **Needs two changes.** (1) MFA: `auth.ts` requires `amr` to contain the string `mfa`; Supabase's `amr` is an array of objects (`method`, `timestamp`) and MFA is signalled by `aal: "aal2"`. With `REQUIRE_MFA` defaulting to true in production, every Supabase token would be rejected. (2) Keys: Supabase exposes a JWKS endpoint only when the project uses asymmetric signing keys (default for projects created after 2025-05-01); a legacy HS256-secret project would not verify. (3) Issuer is `https://<project-ref>.supabase.co/auth/v1`, audience `authenticated`; a `tenant` claim needs a custom access-token hook, otherwise the `TENANT_CODE` fallback applies. ([JWT claims](https://supabase.com/docs/guides/auth/jwt-fields), [asymmetric keys](https://supabase.com/changelog/29289-supabase-auth-asymmetric-keys-support-in-2025)) | code read against docs; **not tested with a real Supabase token** |
| Authorisation | Decided from database state, not token claims (good); implicit tenant-admin role too broad (F-031) | `session.ts`, `policy.ts` |
| Security headers | Missing (T-04) | `curl -I` |
| Rate limiting, proxy trust | None; `trustProxy: true` unconditional (F-017) | `app.ts:32` |
| Secrets | None committed; `.env*` ignored; no secrets in the Vercel project | `git grep`; Vercel envs empty |
| Third-party content | 27 references to `https://images.unsplash.com` in seed data: needed for any Content-Security-Policy `img-src`, and a privacy/availability dependency | `grep` |
| Dependencies | 15 advisories (T-05) | section 7 |

## 7. Test baseline (before any change, commit `dfcbf29`)

| Check | Result | Time |
| --- | --- | --- |
| `npm run lint` (tsc) | **Pass** | 19 s |
| `npm test` | **Pass**: 19 files, 100 tests | 10 s |
| `npm run lint:api` | **Pass** | 3 s |
| `npm run test:api` | **Pass**: API 44 (3 files), domain 10 (1 file) | 4 s |
| `npm run build` | **Pass** | 6 s |
| `npm run size` | **Pass**: initial JS 146.9 KB gzip (budget 200) | 1 s |
| `npm run e2e` | **Pass**: 11 passed, **12 skipped** (visual baselines never generated) | 29 s |
| `bun audit` | **Fail (exit 1)**: 15 vulnerabilities: 2 critical, 3 high, 8 moderate, 2 low | <1 s |
| Real PostgreSQL run | Not run locally. GitHub Actions CI (includes PostgreSQL 16): **success** on `8debb6d`, `4ca7342`, `26086a7` and `dfcbf29` (`gh api …/actions/runs`) | — |

**Pre-existing failures:** none among tests. The only failing check is the dependency audit, which is not part of CI. Nothing was deleted or weakened. Output: `evidence/baseline-test-results.txt`.

## 8. Deployment baseline

- Production serves `dfcbf29` (READY), aliased to `erp.artifysols.com`. The HR routes were checked in production after `26086a7` and open without an error panel.
- Install: `npm install`, unlocked. Build: `vite build`. No environment variables. No preview deployments exist.
- Version drift: production is built from versions that differ from `bun.lock`.
- Headers: HSTS only.

## 9. Audit findings and current status

Status key: PASS · FAIL · PARTIAL · NOT VERIFIED.

### T-01 Deployment and dependency installation — **PARTIAL**

| Field | Detail |
| --- | --- |
| Verified | Build PASS (deployments `26086a7`, `dfcbf29` READY; log no longer shows the `workspace:` error). Workspace dependency `"*"` PASS. **Package manager/lockfile consistency FAIL** (Vercel `npm install`, no lockfile; repo is bun) |
| Files | `vercel.json`, `.github/workflows/ci.yml` (comment "Vercel installs with bun" is wrong), `package.json`, `bun.lock`, `apps/api/package.json` |
| Root cause | Vercel does not use bun for this project. Cause not visible via API: either the project's Install Command setting is overridden, or bun detection is not applied |
| Recommended correction | Check the project setting in the Vercel dashboard (owner). If it is an override, clear it; otherwise add `"installCommand": "bun install --frozen-lockfile"` to `vercel.json`. Test on a **Preview** deployment first. Correct the CI comment. No package-manager change |
| Risk | Medium (every deployment depends on it); reversible by rollback to a READY deployment |
| Tests | Preview build log shows bun and `--frozen-lockfile`; installed versions equal `bun.lock`; READY; smoke crawl |
| Expected | Production and CI install identical versions |
| Category | **E** (hosting configuration) with an **A** part (comment) |

### T-02 Financial journal validation and reversal — **FAIL**

| Field | Detail |
| --- | --- |
| Verified | Six probes on the unmodified store reproduce every defect (`evidence/finance-probes-result.txt`): P1 unbalanced voucher posted (trial balance out by 600); P2 posting into HARD_CLOSED period accepted; P3 parent account does not roll up; P4 caller base amount 99,999 applied instead of 38.5; P5 negative lines accepted; P6 no reversal action among 15 actions |
| Files | `src/modules/finance/services/financeStore.tsx` (`addJournalEntry` l.140, `postJournalEntry` l.156, `lockFiscalPeriod` l.415, `updateCoaBalancesFromLines`), `src/modules/finance/types/financeTypes.ts`, new `financeValidation` module, views that call these, `src/test/` |
| Root cause | The store trusts caller input; period status is a flag nothing reads; no reversal concept |
| Recommended correction | (1) Pure validation function: at least two lines, each line one-sided and non-negative, totals balance to the currency's decimals, base amount derived from amount × rate and rounded, period exists and is open for the posting date, account exists and is postable. (2) `reverseJournalEntry`: new equal-and-opposite voucher linked to the original, original marked reversed, no edit/delete of posted vouchers. (3) Parent balances computed on read. (4) Same rules re-implemented server-side in Phase B with decimal strings (the client check is an interim guard, not the control) |
| Risk | **High** (financial integrity). Low blast radius now (fictional, in-browser data) |
| Tests | Probes P1–P6 become regression tests expecting rejection/consistency; reversal restores balances; period lock; StrictMode single-post test stays green; seed ledger still balances |
| Expected | Invalid entries rejected with a clear message; trial balance difference always 0; reversal available |
| Category | **B** |

### T-03 HR employee lifecycle regression — **PASS**

| Field | Detail |
| --- | --- |
| Verified | `hrLifecycle.test.tsx` (5 tests) in the 100 passing; tab sweep over 124 areas / 430 tabs: 0 crashes; production check of `…/tx-disciplinary-mgmt`, `…/tx-emp-separation`, `…/tx-eosb` and both tabs: no error panel, 0 page errors |
| Files | `EmployeeLifecycleView.tsx`, `hrStore.tsx`, `src/test/hrLifecycle.test.tsx` |
| Residual | The pattern (optional field dereferenced in a view) may exist elsewhere; the sweep only proves no tab crashes today |
| Category | none (done) |

### T-04 Security headers — **FAIL**

| Field | Detail |
| --- | --- |
| Verified | Production returns only `strict-transport-security` |
| Files | `vercel.json` (`headers` block) |
| Root cause | No headers configured |
| Recommended correction | `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `frame-ancestors 'none'`/`X-Frame-Options: DENY`, `Permissions-Policy`; CSP first as **Report-Only** (needs `img-src` for `images.unsplash.com` or replacing those 27 images; `connect-src` for the future API and Supabase hosts), then enforce |
| Risk | Medium: an over-strict CSP can blank the app; hence Report-Only first |
| Tests | `curl -I` assertions; e2e smoke of every module; axe; no CSP violation reports in a crawl |
| Expected | Headers present on all routes; no regressions |
| Category | **C** |

### T-05 Dependency security and accurate AI labels — **FAIL**

| Field | Detail |
| --- | --- |
| Verified | 15 advisories (`bun audit`). Fix paths: **vite 6.4.3 → 6.4.6** (within `^6.2.3`) clears the vite/launch-editor items; **source-map-js** 1.3.0 clears the high item (transitive: override or update); **`@google/genai`** is imported nowhere in `src`; removing it clears ws and protobufjs; **tinypool/vitest** (2 critical, dev-only) needs a **vitest major upgrade** (latest 3.x is 3.2.7); esbuild items via tool updates. AI labels "Gemini QMS Core" and "Gemini Flash 2.5" remain; `metadata.json` still declares a server-side Gemini capability |
| Files | `package.json`, `bun.lock`, `src/modules/quality/components/ai/QualityAICopilotModal.tsx:92`, `src/modules/budgeting/components/ai/BudgetAIAssistantModal.tsx:100`, `metadata.json`, `.github/workflows/ci.yml` (add `bun audit`) |
| Risk | Low for in-range updates; Medium for the vitest major (test tooling); none for production runtime (all critical items are dev-only) |
| Tests | Full baseline after each change; `bun audit` count; build size unchanged |
| Expected | No critical/high advisories in production dependencies; labels say "Demo assistant (simulated)" |
| Category | **A** (labels, unused dependency, in-range updates), **C** (vitest major) |

### T-06 Governance and development documentation — **PARTIAL**

| Field | Detail |
| --- | --- |
| Verified | Present: `CLAUDE.md`, `docs/DEVELOPMENT_PLAN.md`, `docs/adr/0001-backend-stack.md`, the audit reports. Missing: approved hierarchy/roadmap/acceptance-criteria documents (owner), an ADR for the fixed Vercel + Supabase infrastructure and API hosting, an environment-variable reference, a deployment/rollback runbook, `SECURITY.md`/`CONTRIBUTING.md`. Stale: plan §4.1 and ADR 0001 describe a container host; CI comment about bun; `metadata.json` AI Studio leftovers; tracked folder `undefined/` (36 screenshot PNGs, 16 MB, from commit `41d2394`) |
| Files | `docs/*`, `.github/workflows/ci.yml`, `metadata.json`, `undefined/` |
| Risk | Low |
| Category | **D**, and **E** for owner-supplied documents |

### New findings from Phase 0

| ID | Finding | Status | Category |
| --- | --- | --- | --- |
| P0-1 | AFE has no Supabase project connected; premise of brief items 4–5 not met | **FAIL vs. assumption** / NOT VERIFIED | E |
| P0-2 | API MFA check incompatible with Supabase `amr`/`aal` | **FAIL (latent)** | C |
| P0-3 | Production JWT verification supports JWKS only; Supabase project must use asymmetric keys | NOT VERIFIED | E |
| P0-4 | No `branches` table | **FAIL** (requirement unmet) | B/E (Phase 1 design) |
| P0-5 | No RLS; tables would be exposed by Supabase's Data API if created in `public` | **FAIL by design** | C/E |
| P0-6 | Tenant admin implicit all-permission role (F-031) | **FAIL** | C |
| P0-7 | No rate limiting; `trustProxy` unconditional (F-017) | **FAIL** | C |
| P0-8 | API hosting on Vercel not designed (ADR assumes container host) | **FAIL (undefined)** | E/D |
| P0-9 | Preview deployments never exercised | NOT VERIFIED | E |
| P0-10 | Vercel plan (Hobby vs Pro) unknown | NOT VERIFIED | E |
| P0-11 | `bun audit` not in CI; 12 visual tests skipped | PARTIAL | A |
| P0-12 | Tracked `undefined/` folder (16 MB) | **FAIL (hygiene)** | A |

## 10. Recommended correction sequence

| Step | Items | Needs |
| --- | --- | --- |
| 1 | Owner answers decisions E1–E3 (below) | You |
| 2 | **A. Safe, small:** T-05 labels, remove unused `@google/genai`, in-range updates (vite 6.4.6, source-map-js), add `bun audit` to CI as non-blocking, remove `undefined/`, fix CI comment | Approval |
| 3 | **B. Financial integrity:** T-02 (validation, period enforcement, reversal, regression tests), then design the server ledger | Approval |
| 4 | **C. Security:** T-04 headers (Report-Only first), MFA/`aal` handling and JWKS-only note, F-031 role scope, rate limiting/`trustProxy`, vitest major upgrade | Approval |
| 5 | **D. Documentation:** T-06 ADR 0002 (Vercel + Supabase + API hosting), environment reference, runbook, security policy | Approval |
| 6 | **E. Infrastructure (only after approval):** Supabase project and schema strategy (private schema + RLS), Vercel install command (Preview first), API hosting, env vars | Approval per item |
| Gate | Phase 1 starts only on your explicit instruction | You |

## 11. Files likely to require modification

- **A:** `package.json`, `bun.lock`, `.github/workflows/ci.yml`, `src/modules/quality/components/ai/QualityAICopilotModal.tsx`, `src/modules/budgeting/components/ai/BudgetAIAssistantModal.tsx`, `metadata.json`, `undefined/` (delete).
- **B:** `src/modules/finance/services/financeStore.tsx`, `src/modules/finance/services/financeValidation.ts` (new), `src/modules/finance/types/financeTypes.ts`, journal/period views under `src/modules/finance/components/gl/` and `periodend/`, `src/test/financePosting.test.tsx` and new `src/test/financeValidation.test.ts`.
- **C:** `vercel.json`, `apps/api/src/auth.ts`, `apps/api/src/config.ts`, `apps/api/src/app.ts`, `apps/api/src/session.ts`, `packages/domain/src/policy.ts`, `apps/api/src/api.test.ts`, `packages/domain/src/domain.test.ts`, `vitest.config.ts`.
- **D:** `docs/adr/0002-*.md`, `docs/DEVELOPMENT_PLAN.md` §4.1, `docs/runbook.md`, `SECURITY.md`, `CLAUDE.md`.
- **E (after approval):** `apps/api/src/db/schema.ts` and new migration(s) for a private schema, RLS and `branches`, `apps/api/.env.example`, `vercel.json`, Vercel and Supabase project settings.

## 12. Decisions requiring owner approval

| # | Decision | Why it matters | Options and approximate cost |
| --- | --- | --- | --- |
| E1 | **Which Supabase project does AFE use?** Give me the project reference | I cannot inspect or plan against a database that is not identified; `hcm` and `cas` are other applications | (a) New dedicated AFE project (recommended: clean tenant isolation and blast radius); (b) a new schema in an existing project (shares limits and risk); (c) reuse as-is (not recommended). Free plan $0 |
| E2 | **Supabase plan before real data** | Free: projects pause after a week of inactivity; no automatic backups. Pro: from $25/month per project, includes 8 GB disk, daily backups kept 7 days, no pausing; point-in-time recovery is a paid add-on (confirm price) ([pricing](https://supabase.com/pricing)) | Free for fictional development data; Pro before any real accounting data. No change until you approve |
| E3 | **Supabase Auth settings:** asymmetric JWT signing keys, MFA enforcement, a custom access-token hook for the tenant claim | The API verifies via JWKS and requires MFA in production | Configuration only; no cost |
| E4 | **Vercel plan and API hosting:** confirm the team's plan (Hobby is for personal use; Pro lists Developer seats at $20 per user per month, [pricing](https://vercel.com/pricing)). Decide how the API runs: a second Vercel project rooted at `apps/api` running Fastify as a function, or another design that stays on Vercel + Supabase | ADR 0001 assumed a container host; function time limits and database connections need a design | Option (a) Vercel Function: no new provider; cost depends on plan and usage. I will present limits and estimate before building |
| E5 | **Install command change** (`vercel.json`) after a Preview test | Aligns production with `bun.lock` | No cost; reversible |
| E6 | **CSP rollout** in Report-Only first; decide on the 27 external Unsplash images | CSP can break pages | No cost |
| E7 | **Vitest major upgrade** | Clears the two critical dev advisories; touches test tooling | No cost; may need test fixes |
| E8 | **Approved hierarchy, roadmap and acceptance criteria; final logo** | Needed for T-06 and an honest phase status | Owner supplies |
| E9 | **Read-only Supabase inspection once E1 is answered**: run `evidence/supabase-readonly-inspection.sql` yourself, or approve me creating a saved notebook in the project (it writes a notebook object, no data) | Completes brief items 4–5 | No cost |

## What was not verified (limits)

AFE's Supabase project (does not exist or is unidentified); the Vercel install-command setting and plan; Preview deployment behaviour; DNS and certificates; a local real-PostgreSQL run; Supabase tokens against the API; the other Vercel projects (`hcm`, `cas`), which I did not open.

No corrective action has been implemented. Awaiting approval of the sequence in section 10 and answers to E1–E9.
