# 06. Technology architecture

## Constraints

| Constraint | Level | Source |
| --- | --- | --- |
| Keep **Vercel** hosting and the existing **Supabase PostgreSQL** project; no AWS, WorkOS, Auth0 or other new paid infrastructure; no production environment, DNS, database or Vercel setting changes without owner approval; no destructive database changes. | OWNER | Task briefs for Phase 0 onward; **not yet recorded in an ADR** (D-02) |
| Bun is the package manager; `bun.lock` is the only lockfile. | VERIFIED | `CLAUDE.md`, CI |

## Current stack (VERIFIED)

| Layer | Technology | Source |
| --- | --- | --- |
| Web | React 19, TypeScript 5.9, Vite 8 (Rolldown), Tailwind CSS 4, hand-rolled History-API router, Recharts, lucide-react, motion | `package.json`, `CLAUDE.md` |
| Web tests | Vitest 5 + jsdom + Testing Library; Playwright 1.63 (pinned to the container's Chromium) | `package.json` |
| API (not deployed) | Fastify 5, zod 4, Drizzle ORM, `pg`, `jose` (OIDC/JWKS), PGlite for tests | `apps/api/package.json`, ADR 0001 |
| Shared rules | `packages/domain` | ADR 0001 |
| Database design | PostgreSQL; 10 tables, 3 migrations (baseline, append-only audit triggers, 13 currencies); money `numeric(18,3)` | `apps/api/drizzle`, Phase 0 section 5 |
| CI | GitHub Actions: web job and API job (embedded DB and PostgreSQL 16); Bun pinned to 1.3.14 to match Vercel | `.github/workflows/ci.yml` |
| Node | 24 in CI and Vercel | `ci.yml`, Vercel project setting |

## Hosting and data (VERIFIED as of 2026-12-14, read-only inspections)

| Item | State | Source |
| --- | --- | --- |
| Web | Vercel project `afe`; production alias erp.artifysols.com; auto-deploys from `main`; install `bun install --frozen-lockfile`; SPA rewrite; security headers in `vercel.json` | `vercel.json`, Phase 0 section 3 |
| Second Vercel project | `artify-next-gen-erp` in a different Vercel team also deploys this repository (public alias `artify-next-gen-erp.vercel.app`); not inspectable from here | T-04 review; **DECISION NEEDED D-10** |
| Database | Supabase project `Ecosystem`, PostgreSQL 17.12, region ap-south-1 (Mumbai), Free plan, **empty**: 0 tables, no backups, SSL enforcement off, any IP allowed, sign-up open, password minimum 6 | Phase 0 section 4 |
| API | Not deployed anywhere; migrations not applied to Supabase | Phase 0 section 5 |
| Environment variables | None set on the Vercel project | Phase 0 / T-04 review |

## Architecture decisions

| Decision | Level | Record |
| --- | --- | --- |
| Dedicated TypeScript API (Fastify) with PostgreSQL and Drizzle, shared domain package | VERIFIED accepted for the first Phase B slice | ADR 0001 |
| Any OIDC provider; roles, company access and approval limits live in our own database | VERIFIED accepted | ADR 0001 |
| Money as decimal string end to end; audit row in the same transaction; idempotency keys; gapless numbering in the posting transaction; server-side authorisation; problem+json errors | VERIFIED accepted | ADR 0001 |
| Web app stays at the repository root for now | VERIFIED accepted | ADR 0001 |
| **API hosting** (a second Vercel project rooted at `apps/api`, or a separate container host) | **DECISION NEEDED** (D-02). ADR 0001 and plan §4.1 lean to a container host, which conflicts with the owner constraint above; both are stale until decided | Phase 0 T-06 note |
| **Identity provider** (Supabase Auth is the natural fit with the Supabase constraint) | **DECISION NEEDED** (D-03) | ADR 0001 leaves it open |
| Supabase usage rules: AFE tables in a private schema outside the Data API, RLS on every table, API connects with a privileged role; transaction-mode pooler for serverless; Drizzle as the single migration tool; backups, SSL and network limits before real data | PROPOSED (derived from the inspection, not approved) | Phase 0 section 4 |
| Replace the front-end stores by TanStack Query, add React Router, react-hook-form | PROPOSED, not adopted (the app still uses the hand-rolled router and stores). T-12 recommends keeping the router, deferring react-hook-form and adopting TanStack Query at T-13 (ADR 0002, D-25) | plan §4.1, ADR 0002 |
| Worker process, workflow engine, object storage, observability (Sentry, traces) | PROPOSED, not built | plan §4.1, §5 |

## Known mismatches to resolve before first deployment of the API (VERIFIED, not fixed here)

- The API requires `amr` to contain the string `mfa`; Supabase reports MFA as `aal2`, so every Supabase token would be rejected in production.
- CI tests PostgreSQL 16; Supabase runs 17.12.
- `branches` table is missing; tenant admin gets an implicit all-permission role (F-031); `trustProxy` is unconditional (F-017).

Source: Phase 0 sections 4 to 6 and audit register. They are listed so the first API-on-Supabase task starts from facts.

## Environments and secrets

Local, Vercel Preview per branch, production. No staging exists (T-31). Secrets must not be committed; `.env.example`
lists names only. A full environment-variable reference and a deploy and rollback runbook do **not** exist yet (gap G-05).
