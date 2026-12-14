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
