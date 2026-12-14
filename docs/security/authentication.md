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
