# Phase 0 — Repository Inspection and Stabilisation Report (Revision 2)

Artify Financial Ecosystem (AFE) · 2026-12-14 · Commit inspected `dfcbf29` (`main`) · Status: **inspection only, awaiting owner approval. No Phase 1 work has started.**

**What changed in this revision:** the Supabase project **Ecosystem** was created at the owner's request and inspected read-only, so brief items 4–5 are now verified (they were NOT VERIFIED in revision 1). Sections 1, 4, 5, 6, 9, 12 and the limits list are updated. Everything else is unchanged.

What was changed during Phase 0: new files in `docs/phase-0/`; the Supabase project `Ecosystem` (empty). No source, dependency, Vercel setting, DNS, environment variable or existing database was changed. A temporary probe folder under the git-ignored `test-results/` was created and removed. The T-01 and T-03 fixes (commit `26086a7`) were made earlier at the owner's request and are verified here, not repeated.

Evidence: `docs/phase-0/evidence/` (test baseline, finance probes, Supabase inspection, read-only SQL). Audit baseline: `docs/audit/full-system/00-complete-audit-report.md`.

---

## 1. Executive summary

1. **Supabase now exists for AFE.** Project **Ecosystem** (ref `nomrdfmeacrbeukrhsul`) was created in the Free organisation `usmanclaude92`, region **Mumbai (`ap-south-1`)**, PostgreSQL 17.12. It is **empty** (0 tables, 0 policies, 0 users, 0 storage buckets); Supabase's security, performance and health checks report no issues. It is **not yet connected** to the repository or to Vercel (the Vercel project still has zero environment variables). Before this, the repo and Vercel had no Supabase link at all; the team's other Supabase projects (`hcm`, `CAS`, paused, and `Artify MindMap`) were not touched.
2. **Test baseline is green.** Typecheck, 100 web tests, 44 API tests, 10 domain tests, build, bundle budget and 11 end-to-end tests pass; 12 visual tests are skipped. The dependency audit **fails: 15 vulnerabilities** (2 critical, 3 high). No test failures exist before any change.
3. **Audit tasks:** T-01 **PARTIAL** (build fixed and READY; install is still `npm install` with no lockfile although the repo uses bun), T-02 **FAIL** (all six financial probes reproduce), T-03 **PASS**, T-04 **FAIL**, T-05 **FAIL**, T-06 **PARTIAL**.
4. **Financial integrity remains the critical issue.** The Finance store posts unbalanced vouchers, posts into hard-closed periods, applies caller-supplied base amounts, accepts negative lines and has no reversal. Nothing should be built on it until corrected (and re-implemented server-side).
5. **Supabase Auth is compatible with the API with one code change.** Verified: the project signs tokens with **ES256 (asymmetric)**, so the JWKS endpoint works with the API's verifier. Still required: the API's MFA check reads `amr` as strings, but Supabase sends objects and signals MFA with `aal2`, so all Supabase tokens would be rejected in production (section 6).
6. **New Supabase risks found by inspection (defaults, not yet changed):** anyone can sign up (`disable_signup: false`); minimum password length is 6; the database allows non-SSL connections and any IP; the Free plan has no backups; the Data API exposes the `public` schema and **new tables there are granted by default to `anon` and `authenticated`**, so a table created in `public` without RLS would be readable through the public API (section 4).
7. **The data model is a sound seed but incomplete:** tenants, companies and memberships exist; **branches do not**; isolation is application-level with no RLS.
8. **API hosting needs a design decision:** ADR 0001 assumes a container host; with Vercel fixed, the API must run as a Vercel Function (a second project rooted at `apps/api`) or similar. CI tests PostgreSQL 16; Supabase runs PostgreSQL 17.

## 2. Existing architecture (verified)

| Area | Finding | Evidence |
| --- | --- | --- |
| Web | React 19, TypeScript, Vite 6, Tailwind 4 single-page app; hand-rolled History-API router; one React-context store per module | `package.json`, `src/navigation/routeUrl.ts` |
| Modules | 17 modules, 795 routes (17/124/129/525), all load; module runners lazy | audit report 04 |
| Functional vs mock | **All 17 modules run on in-browser mock data**; 9 also persist parts to `localStorage`. Only Finance has a repository seam (`mock` default, `http` unused). The only server-backed capability is the API (companies, audit log), which no screen calls | audit reports 02, 03, 06 |
| API | Fastify 5 + zod 4 + Drizzle; 7 routes; problem+json, idempotency keys, cursor paging, OpenAPI | `apps/api/src/*` |
| Domain package | Exact decimal compare, approval/SoD policy, gapless numbering | `packages/domain/src/*` |
| Database code | 10 tables, 3 migrations, append-only audit log (triggers); `pg` or PGlite. **Not applied to any hosted database yet** | `apps/api/drizzle/*` |
| AI | No model calls; `@google/genai` listed and unused | audit report 08 |
| CI | GitHub Actions: web job (bun frozen install, typecheck, tests, build, size, Playwright) and API job (embedded database and PostgreSQL 16) | `.github/workflows/ci.yml` |

## 3. Existing Vercel configuration (verified read-only)

| Item | Finding |
| --- | --- |
| Project | `afe`, framework `vite`, Node `24.x`; production alias https://erp.artifysols.com |
| `vercel.json` | Rewrite to `/index.html` only. No `headers`, `installCommand`, `buildCommand` |
| Build / install | Default `vite build`; install **`npm install`** (build log) |
| Package manager / lockfile | Repo has **`bun.lock` only**; CI uses `bun install --frozen-lockfile`; Vercel installs unlocked with npm (vite 6.4.6 there vs 6.4.3 in `bun.lock`). Why Vercel does not use bun is **not visible through the API** |
| Workspace dependency | `apps/api` → `@artify/domain` `"*"`; both npm and bun resolve it |
| Environment variables | **None** (`envs: []`) |
| Deployments | `26086a7`, `dfcbf29` and `52bab9a` READY; `8ae74ef`, `8debb6d`, `4ca7342` ERROR (the old `workspace:*` failure) |
| Preview deployments | None ever created; behaviour NOT VERIFIED |
| Protection | SSO protection on non-custom domains; custom domain public |
| Production headers | `strict-transport-security` only |
| Plan | Not exposed by the API (Hobby vs Pro NOT VERIFIED) |
| Integrations | Supabase (external, Free) attached to `hcm` and `cas`; Prisma Postgres (Free), no projects. None on `afe` |

## 4. Existing Supabase architecture (Ecosystem, verified read-only)

| Item | Finding |
| --- | --- |
| Project | `Ecosystem`, ref `nomrdfmeacrbeukrhsul`, organisation `usmanclaude92` (**Free plan**), region `ap-south-1` (Mumbai; Supabase has no Middle East region), created 2026-12-14. Health: db, auth, REST, realtime, storage all healthy |
| Database | PostgreSQL **17.12**, 11 MB. Extensions: `pg_stat_statements`, `pgcrypto`, `plpgsql`, `supabase_vault`, `uuid-ossp`. Schemas: system schemas and an empty `public` |
| Tables, migrations, RLS, policies | **None.** 0 user tables, 0 policies, no migration table other than Supabase's own `auth`/`realtime` |
| Roles | `anon`, `authenticated`, `authenticator`, `service_role` (bypasses RLS), `postgres`, `supabase_admin`, `dashboard_user`, `pgbouncer` |
| Default privileges | In `public`, new tables, sequences and functions are **granted by default to `anon`, `authenticated` and `service_role`** |
| Data API | PostgREST exposes **`public,graphql_public`** (max 1000 rows) |
| Connection pooler | Supavisor, **transaction mode** (suits serverless functions) |
| Network and SSL | Database accepts any IP (`0.0.0.0/0`, `::/0`); **SSL enforcement off** |
| Backups | **None** (Free plan); point-in-time recovery off |
| Auth | Email sign-in on; **sign-up open**; password minimum **6**; TOTP MFA enabled; refresh-token rotation on; captcha off; custom access-token hook **off**; site URL `http://localhost:3000`; 0 users |
| JWT signing | **ES256 in use** (asymmetric, JWKS available); HS256 listed as previously used |
| Storage | 0 buckets |
| Supabase advisors | Security, performance, health: **no issues** (project is empty) |
| What I did not do | No table, schema, user, policy, setting or key was created or changed after project creation. The service-role and anon keys were not read |

**Can the designed database support the requirements?** (repository schema vs. these facts)

| Requirement | Current support | Gap |
| --- | --- | --- |
| Multiple tenants | `tenants`; `tenant_id` on users, companies, audit, attachments, idempotency | No cross-tenant tests |
| Multiple companies per tenant | `companies` | — |
| Multiple branches per company | **None** | Add `branches` and a branch dimension on documents |
| Tenant isolation | Application filters only | **No RLS**; no database role separation; on Supabase a table in `public` is reachable via the Data API unless RLS is on |
| Role-based permissions | `memberships.roles` + tested policy library, decided from database state | Tenant admin gets implicit all-permission role (F-031); web app enforces nothing |
| Financial integrity | `numeric(18,3)`, gapless numbering, idempotency, transactions, append-only audit | **No ledger tables yet**; period status not enforced |
| Audit trails | Same-transaction, append-only, trigger-protected | Covers companies only |

**Design rules for Supabase (confirmed by the inspection):**

1. Create AFE tables in a **private schema** (for example `afe`) that is **not** in the Data API's exposed list, and enable RLS on every table with no permissive policy; the API connects with a privileged role. This avoids the default `anon`/`authenticated` grants.
2. Use the **transaction-mode pooler** from Vercel functions with a small pool; migrations over a direct/session connection. The code uses no session-level features (no advisory locks, `LISTEN`, `SET LOCAL`).
3. Use **one migration tool** (Drizzle) as the source of truth.
4. Before real data: paid plan for backups, SSL enforcement on, restrict network access where possible.

## 5. Current database and migration status

| Item | Status |
| --- | --- |
| Repository migrations | `0000_baseline` (10 tables, 9 secondary indexes), `0001_audit_log_append_only` (function + 2 triggers), `0002_currency_reference_data` (13 currencies). Non-destructive |
| Applied to | Embedded database (tests), CI PostgreSQL 16, local development. **Not applied to Ecosystem** (empty by design until approved) |
| Version difference | CI tests PostgreSQL **16**; Ecosystem runs **17.12**. Add PostgreSQL 17 to the CI matrix before the first apply |
| Runner | Drizzle migrator (`npm run api:migrate` / `AUTO_MIGRATE`) |
| Needed before first apply | Private schema, RLS, `branches`, decision on database password handling (section 12) |

## 6. Authentication and security status

| Area | Status | Evidence |
| --- | --- | --- |
| Web sign-in | **None**; persona switcher cosmetic; `requiredPermissions` never enforced | audit F-002 |
| API token verification | OIDC via JWKS (`OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI`); HS256 dev token only outside production | `auth.ts`, `config.ts` |
| Supabase key type | **ES256 asymmetric: JWKS works.** Expected settings: issuer `https://nomrdfmeacrbeukrhsul.supabase.co/auth/v1`, audience `authenticated`, JWKS `…/auth/v1/.well-known/jwks.json` | signing-keys check; [Supabase docs](https://supabase.com/docs/guides/auth/jwt-fields) |
| **MFA claim mismatch** | `auth.ts` needs `amr` to contain the string `mfa`; Supabase's `amr` is a list of objects and MFA is `aal: "aal2"`. With `REQUIRE_MFA` true in production every Supabase token is rejected. Needs a code change (accept `aal2`) | code vs docs; **not yet tested with a live token** |
| Tenant claim | Custom access-token hook is off; without it the `TENANT_CODE` fallback applies (single tenant). Needs the hook for multi-tenant | auth config |
| Auth hardening needed | Sign-up open, password minimum 6, captcha off, site URL localhost | auth config |
| Authorisation | Decided from database state (good); implicit tenant-admin role too broad (F-031) | `session.ts:72`, `policy.ts:11` |
| Security headers | Missing (T-04) | `curl -I` |
| Rate limiting, proxy trust | None; `trustProxy: true` unconditional (F-017) | `app.ts:32` |
| Secrets | None committed; `.env*` ignored; none in Vercel; the Supabase access token used to create the project is stored in this session's environment settings (revoke when no longer needed) | `git grep`; Vercel envs |
| Third-party content | 27 references to `https://images.unsplash.com` in seed data (CSP and privacy relevance) | `grep` |
| Dependencies | 15 advisories (T-05) | section 7 |

## 7. Test baseline (before any change, commit `dfcbf29`)

| Check | Result | Time |
| --- | --- | --- |
| `npm run lint` (tsc) | **Pass** | 19 s |
| `npm test` | **Pass**: 19 files, 100 tests | 10 s |
| `npm run lint:api` | **Pass** | 3 s |
| `npm run test:api` | **Pass**: API 44, domain 10 | 4 s |
| `npm run build` | **Pass** | 6 s |
| `npm run size` | **Pass**: initial JS 146.9 KB gzip (budget 200) | 1 s |
| `npm run e2e` | **Pass**: 11 passed, **12 skipped** (visual baselines never generated) | 29 s |
| `bun audit` | **Fail (exit 1)**: 15 vulnerabilities (2 critical, 3 high, 8 moderate, 2 low) | <1 s |
| Real PostgreSQL | Not run locally. GitHub Actions (includes PostgreSQL 16): success on `8debb6d`, `4ca7342`, `26086a7`, `dfcbf29` | — |

**Pre-existing failures:** none among tests. Only the dependency audit fails, and it is not part of CI. Nothing was deleted or weakened. Output: `evidence/baseline-test-results.txt`.

## 8. Deployment baseline

- Production serves the latest READY deployment (`52bab9a`) at `erp.artifysols.com`; the HR routes open without an error panel in production.
- Install `npm install` (unlocked), build `vite build`, no environment variables, no preview deployments.
- Version drift between production and `bun.lock`. Headers: HSTS only.

## 9. Audit findings and current status

Status key: PASS · FAIL · PARTIAL · NOT VERIFIED.

### T-01 Deployment and dependency installation — **PARTIAL**

| Field | Detail |
| --- | --- |
| Verified | Build PASS (READY deployments; no `workspace:` error). Workspace dependency `"*"` PASS. **Package manager/lockfile consistency FAIL** |
| Files | `vercel.json`, `.github/workflows/ci.yml` (comment "Vercel installs with bun" is wrong), `package.json`, `bun.lock`, `apps/api/package.json` |
| Root cause | Vercel does not use bun for this project; the cause (project setting override vs detection) is not visible through the API |
| Correction | Owner checks the Install Command setting in the Vercel dashboard; if overridden, clear it, otherwise add `"installCommand": "bun install --frozen-lockfile"` to `vercel.json`, tested first on a **Preview** deployment. Fix the CI comment. No package-manager change |
| Risk | Medium (affects every deployment); reversible by rollback |
| Tests | Preview build log shows bun and `--frozen-lockfile`; installed versions equal `bun.lock`; READY; smoke crawl |
| Expected | Production and CI install identical versions |
| Category | **E** with an **A** part |

### T-02 Financial journal validation and reversal — **FAIL**

| Field | Detail |
| --- | --- |
| Verified | Six probes on the unmodified store reproduce every defect (`evidence/finance-probes-result.txt`): P1 unbalanced voucher posted (trial balance out by 600); P2 posting into HARD_CLOSED period accepted; P3 parent account does not roll up; P4 caller base amount 99,999 applied instead of 38.5; P5 negative lines accepted; P6 no reversal action among 15 actions |
| Files | `src/modules/finance/services/financeStore.tsx` (`addJournalEntry` l.140, `postJournalEntry` l.156, `lockFiscalPeriod` l.415, `updateCoaBalancesFromLines`), `src/modules/finance/types/financeTypes.ts`, new `financeValidation.ts`, journal/period views, `src/test/` |
| Root cause | Store trusts caller input; period status is a flag nothing reads; no reversal concept |
| Correction | (1) Pure validation: at least two lines, one-sided non-negative lines, totals balance to the currency's decimals, base amount derived from amount × rate, period open for the posting date, account postable. (2) `reverseJournalEntry`: equal-and-opposite voucher linked to the original; posted vouchers never edited or deleted. (3) Parent balances computed on read. (4) Same rules server-side in Phase B with decimal strings (the client check is an interim guard, not the control) |
| Risk | **High** (financial integrity); low blast radius now (fictional, in-browser data) |
| Tests | Probes P1–P6 become regression tests; reversal restores balances; period lock; StrictMode single-post test stays green; seed ledger still balances |
| Expected | Invalid entries rejected with a clear message; trial balance difference always 0; reversal available |
| Category | **B** |

### T-03 HR employee lifecycle regression — **PASS**

Verified by `hrLifecycle.test.tsx` (5 tests, in the 100 passing), a tab sweep over 124 areas / 430 tabs with 0 crashes, and a production check of the three HR routes and both tabs (no error panel, 0 page errors). Files: `EmployeeLifecycleView.tsx`, `hrStore.tsx`, `src/test/hrLifecycle.test.tsx`. Residual: the same pattern (optional field dereferenced in a view) may exist elsewhere; the sweep only proves no tab crashes today.

### T-04 Security headers — **FAIL**

| Field | Detail |
| --- | --- |
| Verified | Production returns only `strict-transport-security` |
| Files | `vercel.json` (`headers` block) |
| Correction | `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'`/`X-Frame-Options`, `Permissions-Policy`; CSP first as **Report-Only** (needs `img-src` for `images.unsplash.com` or replacing those 27 images; `connect-src` for the API and `*.supabase.co`), then enforce |
| Risk | Medium: an over-strict CSP can blank the app |
| Tests | `curl -I`; e2e smoke of every module; axe; no CSP violations in a crawl |
| Category | **C** |

### T-05 Dependency security and accurate AI labels — **FAIL**

| Field | Detail |
| --- | --- |
| Verified | 15 advisories. Fix paths: **vite 6.4.3 → 6.4.6** (in range) clears vite/launch-editor items; **source-map-js** 1.3.0 clears the high item; **`@google/genai`** is imported nowhere, removing it clears ws and protobufjs; **tinypool/vitest** (2 critical, dev-only) needs a **vitest major upgrade** (3.2.7 is the latest 3.x). Labels "Gemini QMS Core" and "Gemini Flash 2.5" remain; `metadata.json` still declares a server-side Gemini capability |
| Files | `package.json`, `bun.lock`, `src/modules/quality/components/ai/QualityAICopilotModal.tsx:92`, `src/modules/budgeting/components/ai/BudgetAIAssistantModal.tsx:100`, `metadata.json`, `.github/workflows/ci.yml` |
| Risk | Low for in-range updates; Medium for the vitest major (test tooling); none for the production runtime (critical items are dev-only) |
| Tests | Full baseline after each change; `bun audit` count; build size |
| Category | **A** (labels, unused dependency, in-range updates), **C** (vitest major) |

### T-06 Governance and development documentation — **PARTIAL**

Present: `CLAUDE.md`, `docs/DEVELOPMENT_PLAN.md`, `docs/adr/0001-backend-stack.md`, audit and Phase 0 reports. Missing: approved hierarchy/roadmap/acceptance-criteria documents (owner), an ADR for the fixed Vercel + Supabase infrastructure and API hosting, an environment-variable reference, a deployment/rollback runbook, `SECURITY.md`/`CONTRIBUTING.md`. Stale: plan §4.1 and ADR 0001 (container host), the CI comment about bun, `metadata.json` AI Studio leftovers, the tracked `undefined/` folder (36 PNGs, 16 MB, commit `41d2394`). Risk: Low. Category: **D**, and **E** for owner-supplied documents.

### Additional findings from Phase 0

| ID | Finding | Status | Category |
| --- | --- | --- | --- |
| P0-1 | No Supabase project for AFE | **RESOLVED**: `Ecosystem` created (empty, Free, Mumbai) | — |
| P0-2 | API MFA check incompatible with Supabase `amr`/`aal` | **FAIL (latent)** | C |
| P0-3 | JWKS verification vs Supabase signing keys | **PASS**: ES256 asymmetric in use (verify with a live token) | — |
| P0-4 | No `branches` table | **FAIL** (requirement unmet) | B/E |
| P0-5 | No RLS; tables in `public` would be exposed (default `anon`/`authenticated` grants confirmed) | **FAIL by design** | C/E |
| P0-6 | Tenant admin implicit all-permission role (F-031) | **FAIL** | C |
| P0-7 | No rate limiting; `trustProxy` unconditional (F-017) | **FAIL** | C |
| P0-8 | API hosting on Vercel not designed (ADR assumes container host) | **FAIL (undefined)** | E/D |
| P0-9 | Preview deployments never exercised | NOT VERIFIED | E |
| P0-10 | Vercel plan unknown | NOT VERIFIED | E |
| P0-11 | `bun audit` not in CI; 12 visual tests skipped | PARTIAL | A |
| P0-12 | Tracked `undefined/` folder (16 MB) | **FAIL (hygiene)** | A |
| P0-13 | Supabase sign-up open; password minimum 6; captcha off | **FAIL** (default settings) | C/E |
| P0-14 | Database accepts any IP and non-SSL connections | **FAIL** before real data | C/E |
| P0-15 | Free plan: no backups, projects pause after a week of inactivity | **FAIL** for real data | E |
| P0-16 | CI tests PostgreSQL 16; Supabase runs 17 | PARTIAL | A |
| P0-17 | Access token for the Supabase management API stored in the session environment | Open (revoke when done) | E |
| P0-18 | Database password was generated and discarded; not recorded anywhere | Open: reset in the dashboard before first use | E |

## 10. Recommended correction sequence

| Step | Items | Needs |
| --- | --- | --- |
| 1 | Owner answers the decisions in section 12 (E1 done) | You |
| 2 | **A. Safe, small:** T-05 labels, remove unused `@google/genai`, in-range updates (vite 6.4.6, source-map-js), `bun audit` in CI (non-blocking), remove `undefined/`, fix CI comment, add PostgreSQL 17 to the CI matrix | Approval |
| 3 | **B. Financial integrity:** T-02 (validation, period enforcement, reversal, regression tests), then the server ledger design | Approval |
| 4 | **C. Security:** T-04 headers (Report-Only first), MFA/`aal` handling in `auth.ts`, F-031 role scope, rate limiting/`trustProxy`, vitest major upgrade | Approval |
| 5 | **D. Documentation:** T-06 ADR 0002 (Vercel + Supabase + API hosting + private-schema/RLS rule), environment reference, runbook, security policy | Approval |
| 6 | **E. Infrastructure (after approval):** Supabase hardening (close sign-up, password policy, access-token hook, SSL enforcement, network restrictions), private schema + RLS + `branches` migration, Vercel install command (Preview first), API hosting, environment variables | Approval per item |
| Gate | Phase 1 starts only on your explicit instruction | You |

## 11. Files likely to require modification

- **A:** `package.json`, `bun.lock`, `.github/workflows/ci.yml`, the two AI modal files, `metadata.json`, `undefined/` (delete).
- **B:** `src/modules/finance/services/financeStore.tsx`, `financeValidation.ts` (new), `financeTypes.ts`, journal/period views under `src/modules/finance/components/gl/` and `periodend/`, `src/test/financePosting.test.tsx`, new `src/test/financeValidation.test.ts`.
- **C:** `vercel.json`, `apps/api/src/auth.ts`, `config.ts`, `app.ts`, `session.ts`, `packages/domain/src/policy.ts`, API and domain tests, `vitest.config.ts`.
- **D:** `docs/adr/0002-*.md`, `docs/DEVELOPMENT_PLAN.md` §4.1, `docs/runbook.md`, `SECURITY.md`, `CLAUDE.md`.
- **E (after approval):** `apps/api/src/db/schema.ts` and new migrations (private schema, RLS, `branches`), `apps/api/.env.example`, `vercel.json`, Supabase and Vercel project settings.

## 12. Decisions requiring owner approval

| # | Decision | Why it matters | Options and approximate cost |
| --- | --- | --- | --- |
| E1 | ~~Which Supabase project does AFE use?~~ | **Done:** `Ecosystem`, Free, Mumbai | $0 |
| E2 | **Plan before real data** | Free: no automatic backups, pauses after a week of inactivity, only 2 active projects. Pro: from $25/month per project, daily backups kept 7 days, no pausing; point-in-time recovery is a paid add-on (confirm price) ([pricing](https://supabase.com/pricing)) | Free for fictional data; Pro before any real accounting data |
| E3 | **Supabase hardening** (close open sign-up or make it invite-only, password policy, captcha, access-token hook for the tenant claim, SSL enforcement, network restrictions, site URL) | Defaults are open; the API requires MFA and a tenant claim | Configuration only; no cost. I will not change these without approval |
| E4 | **Vercel plan and API hosting:** confirm the plan (Hobby is for personal use; Pro lists Developer seats at $20 per user per month, [pricing](https://vercel.com/pricing)); decide how the API runs: a second Vercel project rooted at `apps/api` running Fastify as a function, or another design on Vercel + Supabase | ADR 0001 assumed a container host; function time limits and connection pooling need a design | Vercel Function: no new provider; cost depends on plan and usage. I will present limits and an estimate before building |
| E5 | **Install command change** in `vercel.json` after a Preview test | Aligns production with `bun.lock` | No cost; reversible |
| E6 | **CSP rollout** in Report-Only first; decision on the 27 external Unsplash images | CSP can break pages | No cost |
| E7 | **Vitest major upgrade** | Clears two critical dev advisories; touches test tooling | No cost; may need test fixes |
| E8 | **Approved hierarchy, roadmap, acceptance criteria; final logo** | Needed for T-06 and an honest phase status | Owner supplies |
| E9 | ~~Read-only Supabase inspection~~ | **Done** (Management API read-only SQL and `get_issues`; no notebook created) | — |
| E10 | **Data residency:** Ecosystem is in Mumbai (no Middle East region exists on Supabase). Confirm this satisfies your Omani data-handling requirements before real data | The region cannot be changed later; a new project and migration would be needed | $0 now |
| E11 | **Secrets housekeeping:** revoke the Supabase access token used to create the project (or tell me to keep it for further setup); reset the database password in the dashboard before first use; decide where the connection string and keys will live (Vercel sensitive environment variables) | Credentials must not be committed or shared | No cost |

## What was not verified (limits)

Vercel install-command setting and plan; Preview deployment behaviour; DNS and certificates; a local real-PostgreSQL run; Supabase tokens against the API (no user exists yet); the other Supabase and Vercel projects (`hcm`, `CAS`, `Artify MindMap`, `cas`), which I did not open; RLS behaviour (no tables exist).

No corrective action has been implemented. Awaiting approval of the sequence in section 10 and answers to the open decisions in section 12.
