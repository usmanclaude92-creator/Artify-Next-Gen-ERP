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
