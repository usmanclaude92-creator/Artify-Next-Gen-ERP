# 07. Security, permissions and multi-tenancy

## Principles

The first six are VERIFIED as accepted rules (ADR 0001 and `CLAUDE.md`). The rest are PROPOSED (plan section 3, Phase 0 inspection) until approved.

| # | Principle | Level |
| --- | --- | --- |
| 1 | The server is the source of truth for validation, approval limits, segregation of duties (SoD), period locks and numbering; the UI only reflects them. | VERIFIED rule; implemented in the API library only |
| 2 | Authorisation is decided from database state, never from token claims (`decideApproval`, `can`): same company, permission, never your own document, within your approval limit. | VERIFIED |
| 3 | Posted means immutable; corrections are reversals. | VERIFIED in the Finance front-end store; not on a server |
| 4 | Every state change writes an append-only audit row in the same transaction. | VERIFIED (companies only) |
| 5 | Money is a decimal string end to end. | VERIFIED |
| 6 | No secrets in the repository or browser bundle; `AUTH_DEV_SECRET`/`dev-token` for local use only, refused in production. | VERIFIED |
| 7 | Multi-entity from day one: group, company, branch; every record scoped to a company. | PROPOSED |
| 8 | Tenant isolation enforced by the database (row-level security) as a second safety net behind the service layer. | PROPOSED |
| 9 | Least privilege: the API uses a privileged database role; AFE tables are not reachable through Supabase's public Data API. | PROPOSED |
| 10 | Personal data (HR, payroll) restricted by role; designed for Oman's Personal Data Protection Law; data region confirmed before real data. | PROPOSED; D-06 |

## Current state

| Area | State | Level | Source |
| --- | --- | --- | --- |
| Web sign-in | **Implemented but dormant (T-07).** Demo mode is the default: the persona switcher is a labelled, permission-free simulation, `requiredPermissions` is not enforced, anyone opening the site sees everything. Real Supabase sign-in (password + TOTP, protected routes, role from the server) is opt-in and fails closed; it needs owner decisions, CSP origins and an enrolment path before use. | VERIFIED | [authentication.md](../security/authentication.md) |
| API authentication | OIDC token verified against the provider's JWKS (ES256/RS256/EdDSA only, expiry required, `anon`/`service_role` rejected, Supabase `aal2`/TOTP recognised, tenant from `app_metadata` only); MFA required in production; account status and company membership looked up in the database | VERIFIED | `apps/api/src/auth.ts`, `session.ts` |
| Roles and limits | Stored in `memberships` (roles, approval limits); policy library with tests | VERIFIED | `packages/domain` |
| Tenancy model | `tenants` → `companies`; `tenant_id` on users, companies, audit, attachments, idempotency keys. **No `branches`.** Isolation by `tenant_id` filters in queries only. | VERIFIED | Phase 0 section 4 |
| Row-level security | **None.** No cross-tenant tests. | VERIFIED | Phase 0 section 4 |
| Implicit tenant-admin role | Grants all permissions (F-031) | VERIFIED | audit F-031 |
| Rate limiting | None; `trustProxy` set unconditionally | VERIFIED | audit F-017 |
| Browser security headers | CSP with `frame-ancestors 'none'`, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy, COOP, HSTS (no preload) | VERIFIED | `docs/security/security-headers.md` |
| Dependency advisories | `bun audit` reports 0 advisories (T-05: unused `@google/genai` and `autoprefixer` removed, `source-map-js` updated, flat `esbuild` override) | VERIFIED | `bun audit`, T-05 branch |
| Supabase Auth | Sign-up open, password minimum 6, captcha off, MFA (TOTP) enabled, site URL `http://localhost:3000`, custom access-token hook off | VERIFIED 2026-12-14 | Phase 0 section 4 |
| Secrets | None committed. A Supabase management token used to create the project is stored in the session environment of the tooling; revoke when no longer needed (D-11) | VERIFIED | Phase 0 section 6 |
| Segregation-of-duties data | SoD screens in modules 01 and 17 are mock data; no server rule set exists | VERIFIED | audit reports 03, 09 |

## Permission model

| Aspect | State | Level |
| --- | --- | --- |
| Permission strings | Navigation data carries `requiredPermissions` per transaction | VERIFIED (not enforced) |
| Role catalogue, SoD matrix, approval chains, delegation | Not defined as requirements. The demo tenant seeds 7 people with roles and limits for tests. | DECISION NEEDED (D-01) |
| Who may administer tenants versus companies | Not defined; F-031 shows the current default is too broad | DECISION NEEDED |

## Multi-tenancy design questions

Tenant versus company versus branch semantics, per-tenant data residency, whether customers share one database, and how
the tenant claim reaches the token (Supabase needs a custom access-token hook; without it a single-tenant fallback applies)
are open ([09](09-owner-decisions-register.md) D-02, D-06). Until then the API's single-tenant fallback is the only
tested configuration.
