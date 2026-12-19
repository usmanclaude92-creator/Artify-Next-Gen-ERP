# Authentication, sessions and server-side authorisation (plan T-07)

Status: implemented and **dormant**. The deployed app still runs in demo mode (no sign-in) because no Supabase project is connected and no
environment variable is set. Nothing here touches the empty `Ecosystem` Supabase project.

## Two separate things

| | Demo persona switcher | Real sign-in |
| --- | --- | --- |
| Default | On (nothing configured) | Off until configured |
| What it is | A cosmetic simulation of seven executive personas; labelled "Demo persona: a simulation, not a real sign-in" | Supabase Auth password + TOTP second factor |
| Grants permissions | **Never.** It changes what the screens display, nothing is sent to the API | The API grants permissions from its own database |
| In real mode | Hidden; the role shown comes only from `GET /v1/me` and cannot be switched | Active |

## How it works

```
Browser ── password + TOTP ──▶ Supabase Auth ──▶ JWT (ES256, aal2)
Browser ── Authorization: Bearer <JWT>, X-Company-Id ──▶ AFE API
AFE API: verify signature (JWKS), issuer, audience, expiry, role=authenticated, aal2/mfa
         → find the user in our database → account ACTIVE? company membership? roles? approval limit?
         → every action checked server-side (can / decideApproval / requirePermission)
```

- **Browser (`src/auth/`):** `authConfig.ts` reads the settings and **fails closed** (a half-configured deployment shows an error screen, never the demo app). `authClient.ts` is the only code that talks to Supabase (`@supabase/auth-js`, loaded on demand, so demo mode and first page load do not pay for it). `AuthContext.tsx` holds the state; `AuthScreens.tsx` renders sign-in, second factor, "checking", "no access" and misconfiguration screens. **Protected routes:** until the user is signed in *and* the API has recognised them (`GET /v1/me`), `App.tsx` renders none of the app: no sidebar, no module, no data.
- **Sessions:** Supabase issues short-lived access tokens and rotating refresh tokens; the library refreshes them and keeps them in `localStorage` under `artify_auth_session`. A sign-out in another tab, a failed refresh, or an API `401` closes the app here too. The API itself is stateless: it trusts only a verified token plus its own database.
- **Server (`apps/api/src/auth.ts`, `session.ts`):** accepts only `ES256`/`RS256`/`EdDSA` signatures (never `none`, never HS256 with a public key), requires `exp` and `sub`, rejects `anon` and `service_role` tokens, requires a second factor in production (`aal2`, or an `amr` entry `totp`, `webauthn` or `mfa`; password and magic link do not count), and reads the tenant only from the `tenant` claim or `app_metadata` (admin-controlled), **never `user_metadata`**. Roles, company access and approval limits come from the database. `requirePermission` is the server-side check for the active company. `GET /v1/me` returns the permissions the server grants, for display only.
- **What the browser can never do:** pick a role, raise its own permissions, or choose a tenant. Headers such as `X-Role` are ignored; `X-Company-Id` is accepted only for a company the user belongs to.

## Enabling it (needs owner approval; not done)

1. Decide D-02, D-03 and D-13 in `docs/governance/09-owner-decisions-register.md` (when that document set is merged): API hosting, identity provider, Supabase hardening (invite-only sign-up, password policy, captcha, MFA enforcement).
2. Create the users in the AFE database (`users`, `memberships`) and in Supabase Auth; set the Supabase access-token hook (or `app_metadata.tenant`) for multi-tenant use.
3. Set on the API: `OIDC_ISSUER=https://<project>.supabase.co/auth/v1`, `OIDC_AUDIENCE=authenticated`, `OIDC_JWKS_URI=https://<project>.supabase.co/auth/v1/.well-known/jwks.json`, `CORS_ORIGINS=<web origin>`.
4. Set on the web build: `VITE_AUTH_MODE=supabase`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL`.
5. **Add the exact Supabase and API origins to `connect-src` in `vercel.json`** and to `src/test/securityPolicy.ts` in the same commit (CSP is `connect-src 'self'` today, so sign-in cannot reach Supabase until this is done).
6. Test on a Preview deployment first.

## CSP origins required to enable sign-in (not applied)

Production sends `connect-src 'self'` (T-04), so a browser cannot reach Supabase or the API from another origin. Enabling real sign-in
needs exactly two origins added to `connect-src` in `vercel.json`, in the same commit as the change to `src/test/securityPolicy.ts`
(its `only('connect-src', ...)` expectation) and after a Preview test:

| Origin | Used for | Example |
| --- | --- | --- |
| The Supabase project URL | Password sign-in, token refresh, second-factor challenge and verify, sign-out (`@supabase/auth-js`, plain `fetch`) | `https://<project-ref>.supabase.co` |
| The AFE API origin | `GET /v1/me` and every later API call | `https://<api-host>` |

Resulting directive: `connect-src 'self' https://<project-ref>.supabase.co https://<api-host>`. Rules: exact origins only (the tests reject `*`,
`https:`, `http:`, `ws:`, `wss:`); no realtime or storage is used, so no `wss:` origin is needed; the API must also list the web origin in
its `CORS_ORIGINS`. Until the project ref and API host are decided (D-02), the values stay unknown and nothing is changed.

## Second-factor (MFA) enrolment requirement

- **Server rule:** in production the API requires a second factor by default (`REQUIRE_MFA`), accepting `aal2` or a `totp`/`webauthn`/`mfa` method.
  A session that has only a password is refused with `mfa_required`.
- **Browser behaviour today:** a user with an enrolled TOTP factor sees the code screen after the password. A user **without** a factor sees "No access: a
  second factor is required and none is set up", and the API is not called. The app has **no enrolment screen**, so a new user cannot enrol by themselves.
- **Before the first real user can sign in, one of these must be chosen (owner decision, D-03/D-13):**
  1. *Administrator-assisted:* enrol each user's TOTP factor through Supabase (dashboard or admin API) before first sign-in. No new screen.
  2. *Self-service enrolment screen:* a follow-up task using `auth.mfa.enroll` (QR code and secret), `challengeAndVerify`, plus recovery codes or an admin reset path.
- **Also decide:** whether TOTP is the only method (WebAuthn is accepted by the API), what happens when a device is lost, and whether Supabase MFA enforcement is switched on.
- **Development only:** `REQUIRE_MFA=false` on the API together with `VITE_AUTH_REQUIRE_MFA=false` in the web build skips the factor; never in production.

## Enabling checklist (all steps need owner approval; none done)

1. Decisions D-02 (API hosting and region), D-03 (identity provider, MFA method), D-13 (Supabase hardening).
2. Supabase: invite-only sign-up, password policy, MFA enforcement; create users; AFE `users` and `memberships` rows for the same subjects.
3. API environment: `OIDC_ISSUER`, `OIDC_AUDIENCE=authenticated`, `OIDC_JWKS_URI`, `CORS_ORIGINS`; apply migrations to the database.
4. Web environment: `VITE_AUTH_MODE=supabase`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL`.
5. CSP origins as above, with the test expectation.
6. Verify on a Preview deployment (`npm run check:headers -- <url>`), then production.

## Company context (plan T-08)

The company chosen in the top bar scopes what modules load and what the API is asked for.

- **Props:** every module runner receives `companyId` and `branchId` (`ModuleRunnerProps`, `src/navigation/moduleRegistry.ts`). Demo mode passes a demo company id; real sign-in passes the **API company id** taken from `GET /v1/me`.
- **Selector:** demo mode lists the demo companies. With real sign-in it lists only the companies the server says the user belongs to, with their roles; the demo companies are never offered.
- **Repositories:** a repository's `load(scope)` sends `X-Company-Id` (`scopeHeaders` in `src/services/dataSource.ts`). The API accepts it only for a company the user belongs to (organisation administrators: any company of their organisation) and answers `403 company_not_allowed` otherwise. Finance is the only module with an `http` repository; `FinanceProvider` reloads when `companyId` changes, empties the previous company's records first and ignores a late answer for the company the user left.
- **Audit trail:** for a non-administrator the API reads only the active company, whatever `companyId` the query says.
- **Demo data is not company-specific.** In demo mode every module still shows the same fictional data for every company; switching company changes the header and dashboard only. Modules without a repository (all except Finance) cannot be scoped until they get one.
- **Branch:** `branchId` is passed to modules but is still the demo selector only. The API has no `branches` table, so branch scoping needs a database migration and an owner-approved design (not done).

## Not done, on purpose (reported, not fixed)

| Item | Why |
| --- | --- |
| Second-factor **enrolment** screen | Needs the owner's MFA policy; a user with no factor is blocked with a clear message |
| Sign-up, password reset, SSO, invitations | Product and policy decisions (D-03, D-13) |
| Rate limiting, trusted-proxy setting | Roadmap T-10 (`trustProxy` is still unconditional) |
| Tenant administrator's implicit all-permission role | Roadmap T-09 / F-031 |
| Row-level security, cross-tenant isolation tests in the database | Roadmap T-09 |
| Idle timeout and "sign out everywhere" | Not requested; Supabase tokens expire and refresh rotates |
| Audit rows for sign-in events | Needs an event model (T-14) |
| Per-screen permission gating in the browser | The API enforces; browser gating would be cosmetic only |

## Tests

`apps/api/src/auth.test.ts` (provider-shaped ES256 tokens: aal2/TOTP accepted, aal1 rejected, `anon`/`service_role` rejected, no `exp`, expired, wrong issuer/audience/key, HS256 and unsigned tokens, tenant from `app_metadata` only; every protected route answers 401 without a token; permissions come from the database) and `src/test/auth.test.tsx` (fail-closed configuration, signed-out shows only the form, bearer token sent, generic failure message, second-factor step, no-factor block, 401/403 from the API shows no app, sign-out, session lost elsewhere, persona switcher hidden and role from the server, demo mode unchanged).

## Neon Auth (dev branch, chosen 2026-12-19)

The database and API host are on Neon, so the dev sign-in uses Neon Auth (managed Better Auth) instead of Supabase Auth. Supabase mode stays in the code.

- **Web:** `VITE_AUTH_MODE=neon`, `VITE_NEON_AUTH_URL=<auth base url>`, `VITE_API_BASE_URL=<api>`. `createNeonAuthClient` (`src/auth/authClient.ts`) uses `@neon/auth`, loaded on demand; it signs in with email and password and sends the 15-minute EdDSA JWT from `token()` as the bearer token (cached until 60 s before expiry). The session cookie belongs to Neon Auth, not to this app.
- **API:** `OIDC_ISSUER` and `OIDC_AUDIENCE` are both the Auth host origin (`https://<ep-id>.neonauth.<region>.aws.neon.tech`, no path), `OIDC_JWKS_URI=<auth base url>/.well-known/jwks.json`, `REQUIRE_MFA=false`. Verified against a real dev token: `sub` is the Neon Auth user id, `role` is `authenticated`.
- **Linking:** the API finds the user by `users.subject` = the Neon Auth user id (and email for display). A new Neon Auth user has no AFE access until a `users` row and `memberships` exist.
- **Limits:** Neon Auth has no second factor, so this setup cannot meet the production MFA rule (D-03); production needs an owner decision (self-managed Better Auth with the two-factor plugin, or another provider). Sign-up is open on the dev Auth branch: restrict it before sharing the dev URL.
- **Origins to add to the CSP `connect-src` (not applied, the API URL is not known yet):** the Auth host origin and the API origin, in `vercel.json` and `src/test/securityPolicy.ts` together. The dev origin `https://dev-erp.artifysols.com` is already a trusted domain on the Auth branch.
