# AFE API as a Neon Function (dev branch)

The API runs on the Neon `dev` branch as the function `afeapi` (`apps/api/src/function.ts`, a fetch handler around the Fastify app). Declared in `neon.ts`; the prebuilt bundle is `deploy/neon-fn/index.mjs` (`npm run build:function -w @artify/api`, `bundler: "none"`, `@electric-sql/pglite` is never loaded).

## Deploy (needs the Neon CLI signed in; cannot be done from the cloud session)

```bash
npm ci   # or bun install --frozen-lockfile
npm run build:function -w @artify/api
neon auth                      # once; browser login
neon link --project-id sweet-term-08735373 --branch dev   # or: neon checkout dev
neon deploy --env .env.fn      # .env.fn is gitignored
neon functions get afeapi      # prints invocation_url
```

`.env.fn` (never commit):

```
AFE_DATABASE_URL=<dev branch connection string for role afe_dev>
OIDC_ISSUER=https://ep-proud-hill-bh5plk6f.neonauth.c-10.eu-central-1.aws.neon.tech
OIDC_AUDIENCE=https://ep-proud-hill-bh5plk6f.neonauth.c-10.eu-central-1.aws.neon.tech
OIDC_JWKS_URI=https://ep-proud-hill-bh5plk6f.neonauth.c-10.eu-central-1.aws.neon.tech/neondb/auth/.well-known/jwks.json
CORS_ORIGINS=https://dev-erp.artifysols.com
```

Notes:
- Neon injects `DATABASE_URL` for `neondb_owner`; the tables belong to `afe_dev`, so the function reads `AFE_DATABASE_URL` first.
- `REQUIRE_MFA=false` because Neon Auth has no second factor (dev only). `TRUST_PROXY=1` assumes one proxy hop: check `X-Forwarded-For` on the deployed URL.
- Never deploy to the `main` (production) Neon branch from this setup.
- After the first deploy add the function origin to the web CSP `connect-src` (`vercel.json` and `src/test/securityPolicy.ts` together) and set `VITE_AUTH_MODE=neon`, `VITE_NEON_AUTH_URL`, `VITE_API_BASE_URL`, `VITE_DATA_SOURCE=http` on the Vercel project `afe-dev`.
- A Neon Auth user needs a `users` row (`subject` = the Auth user id) and `memberships` before the API lets them in.

## Current dev deployment (2026-12-19)

- Function `afeapi` on the Neon `dev` branch: `https://br-winter-leaf-bhnl7fxz-afeapi.compute.c-10.eu-central-1.aws.neon.tech` (health: `/healthz`, readiness: `/readyz`).
- Deployed with `neon functions deploy afeapi --src <folder with index.mjs>` (the CLI re-bundles; the committed bundle stubs pglite so that works). Secrets and settings were then set with the Neon MCP `deploy_function` (no zip needed after the first deploy). Instances of an older deployment can keep answering for about a minute after a redeploy and return 503 `unavailable`; redeploy once more if it persists.
- Vercel project `afe-dev` has `VITE_AUTH_MODE=neon`, `VITE_NEON_AUTH_URL`, `VITE_API_BASE_URL`, `VITE_DATA_SOURCE=http` (production and preview). The web app has a sign-in screen only; accounts are created in Neon Auth (sign-up is open on the dev Auth branch, but the API refuses anyone without an AFE `users` row).
- Dev database: the Neon Auth test user is linked to the demo CFO (`users.subject`).
