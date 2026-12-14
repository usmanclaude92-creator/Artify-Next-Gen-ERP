# 09 — Security and Enterprise Readiness Audit

Audit date: 2026-12-14. Method: source review, dependency audit (`bun audit`), header and asset check against production (curl, read-only), review of the API session/policy code. **No penetration testing and no exploitation was performed.** No credentials were read or printed.

## 1. Summary

The product has no sign-in, no authorisation and no server-side data for 16 of 17 modules; every user sees everything and all data lives in the browser. The Phase B API has a sound security design (OIDC verification, database-driven authorisation, append-only audit, tenant filters) but is not connected to the web application and not deployed. Overall: **not enterprise-ready.**

## 2. Control table

| # | Control | Status | Evidence |
| --- | --- | --- | --- |
| 1 | User authentication in the web app | **Missing** | No login, no session; persona switcher in the top bar ("Switch Executive Role (Simulate Persona)") is cosmetic (F-002) |
| 2 | Authentication on the API | Implemented (API only) | OIDC token verification with `jose`; dev token only when `AUTH_DEV_SECRET` is set; config refuses dev secrets in production; 44 API tests pass |
| 3 | Role/permission enforcement in the UI | **Missing** | `requiredPermissions` appears in navigation data but is never read |
| 4 | Authorisation decided from database state | Implemented (API) | `session.ts` loads memberships from the database, not token claims; `decideApproval`/`can` in `@artify/domain` |
| 5 | Least privilege | **Weak** | Tenant administrators receive an implicit `admin` role with every permission including POST, REVERSE, DELETE (`session.ts:72`, `policy.ts:11`) (F-031) |
| 6 | Segregation of duties | Partial | Library enforces maker ≠ approver and is unit-tested; not wired to any workflow; web approvals are client-side (F-012) |
| 7 | Tenant / company isolation | Partial | API queries filter by tenant; no row-level security; no cross-tenant tests (F-015); web: none |
| 8 | Audit trail | Partial | API append-only `audit_log` with database triggers, in-transaction, tested; covers companies only. 16 modules: none (F-013) |
| 9 | Input validation | Implemented (API) | zod schemas on every route, generated OpenAPI |
| 10 | Output encoding / XSS | Good | React escaping; no `dangerouslySetInnerHTML` found |
| 11 | Dynamic code execution | Low risk | `new Function` in `reportExecutionEngine.ts:211`, input restricted by a digit/operator whitelist (F-026) |
| 12 | Security response headers | **Missing** | Production sends only HSTS: no CSP, X-Frame-Options/frame-ancestors, X-Content-Type-Options, Referrer-Policy (F-016). `vercel.json` has only a rewrite |
| 13 | CORS and headers on the API | Implemented | `@fastify/helmet`, default-deny CORS |
| 14 | Rate limiting / abuse control | **Missing** | None on the API; `trustProxy: true` unconditional, so client IP can be spoofed behind an untrusted path (F-017) |
| 15 | Secrets management | Good in repo, unverified in production | No secrets committed; `.env*` ignored; Authorization redacted in API logs; real secret store and rotation not verified |
| 16 | Dependency security | **15 known advisories** | `bun audit` (C-14): 2 critical, 3 high, 8 moderate, 2 low — vitest/tinypool (dev), vite, source-map-js, launch-editor, `@google/genai` → protobufjs/ws (F-018). Production build uses unlocked `npm install`, so versions drift (F-009) |
| 17 | Sensitive data in the browser | **Risk** | 9 modules write HR, banking, customer and similar sample records to `localStorage` (67 `artify_*`/`ARTIFY_ERP_*` key families), unencrypted, unversioned (F-025). Data is fictional today; this would be unacceptable with real data |
| 18 | Error information leakage | Minor | The error panel prints `error.message` to the user; API returns problem+json without stack traces |
| 19 | Session management, MFA, SSO | **Missing** | None in the web app |
| 20 | Data protection (encryption at rest, backup, retention) | **Missing** | No database in production; no retention policy; idempotency keys never expire (F-028) |
| 21 | Logging and monitoring | **Missing** | Request logs only; no alerting, error tracking or log shipping (F-019) |
| 22 | Secure SDLC | Partial | CI runs typecheck, tests, build, budget, accessibility checks; no SAST, secret scanning or dependency review in CI |
| 23 | Privacy / data-residency (Oman) | Not addressed | Hosting region undecided (plan section 16) |
| 24 | Penetration test, threat model | Not done | Out of audit scope; recommended before go-live |

## 3. Who can see what today

- **Web app:** every visitor sees all 17 modules and all records. The persona switcher and company selector do not restrict anything. Administrators, finance staff and auditors are indistinguishable.
- **API (when deployed):** a tenant administrator sees all companies in the tenant and the full audit log, and receives all permissions implicitly (F-031). A member sees only companies they belong to. This is correct for companies, but untested across tenants.

## 4. Audit-forbidden checks, recorded as limitations

No live scanning of the production host beyond reading response headers and static assets; no authenticated testing (no accounts exist); environment variables, access controls and DNS of the Vercel project were not inspected (read-only deployment listing only).

## 5. Priority actions (see report 13)

1. Web sign-in with OIDC and a typed API client (T-07); enforce `requiredPermissions` at route level and in the API.
2. Replace implicit admin with explicit role assignments (F-031; T-09).
3. Add security headers incl. CSP via `vercel.json` (F-016; T-04).
4. Rate limiting and a correct `trustProxy` setting (F-017; T-10).
5. Bring dependencies to patched versions and add `bun audit` to CI (F-018; T-05).
6. Row-level security and cross-tenant tests (F-015; T-09). Authorised penetration test before go-live (T-32).
