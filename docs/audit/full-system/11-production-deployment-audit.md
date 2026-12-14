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
