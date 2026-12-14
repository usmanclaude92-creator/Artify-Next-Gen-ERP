# Production security headers (plan T-04)

The headers are defined once, in `vercel.json` (`headers`, source `/(.*)`: every page, deep link and asset). Vercel applies them to production and Preview deployments alike. No environment variable or Vercel project setting is involved.

| Header | Value | Why |
| --- | --- | --- |
| `Content-Security-Policy` | see below | Blocks injected scripts, plugins, framing and unexpected network calls. |
| `X-Content-Type-Options` | `nosniff` | Browsers must honour the declared type; a script or stylesheet with the wrong type is refused. |
| `X-Frame-Options` | `DENY` | Legacy twin of `frame-ancestors 'none'` for browsers that ignore CSP. |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Other origins (the avatar host) receive only the origin, never a path. |
| `Permissions-Policy` | camera, microphone, geolocation, payment, usb, display-capture all `()` | The app uses none of them; a compromised script cannot request them. Clipboard is left alone (two screens copy text). |
| `Cross-Origin-Opener-Policy` | `same-origin` | Isolates the app window from windows opened by or opening other origins. |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` | Vercel already sends `max-age=63072000`; setting it here keeps it in version control and adds `includeSubDomains`, which covers only the host that sent it. **No `preload`**: that is an irreversible commitment and needs an explicit owner decision. |

## Content-Security-Policy

```
default-src 'self'; script-src 'self'; style-src 'self';
img-src 'self' data: https://images.unsplash.com; font-src 'self'; connect-src 'self';
frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self';
upgrade-insecure-requests
```

- No `'unsafe-inline'` and no `'unsafe-eval'` anywhere. The production build has no inline script or style, and React/Recharts/motion set styles through the CSSOM, which `style-src 'self'` allows. The one `new Function` in the codebase (BI calculated fields) was replaced by `evaluateArithmetic` (`src/modules/business-intelligence/services/safeArithmetic.ts`), tested against the old behaviour.
- `images.unsplash.com` is the only remote origin: demo avatars in HR and System Management seed data.
- `connect-src 'self'` matches today's app (mock data, no network calls; `src/services/dataSource.ts` is the only code that calls `fetch`). **When the web app starts calling the API** (`VITE_DATA_SOURCE=http`, `VITE_API_BASE_URL`) or Supabase, add that exact origin to `connect-src` in the same commit; `src/test/securityHeaders.test.ts` and the e2e spec are the places to extend. Do not add wildcards: the tests reject `*`, `https:`, `http:`, `ws:` and `wss:`.

## Tests

- `src/test/securityHeaders.test.ts`: `vercel.json` meets the policy, weakened variants are rejected, and the code stays inside it (no `eval`/`new Function`, no inline script in `index.html`, network calls only in `dataSource.ts`, remote images only from allowed origins, no frames or external scripts).
- `e2e/security-headers.spec.ts`: replays the exact `vercel.json` headers onto the production build served by `vite preview` (which ignores `vercel.json`), browses the dashboard, AI, all 17 modules and key screens, and fails on any CSP violation or header complaint; proves another origin cannot frame the app (with a control that shows the frame loads without the protections).
- `src/test/safeArithmetic.test.ts`: the evaluator matches the old `new Function` results on 6,000 generated expressions.
- Deployed check: `npm run check:headers -- https://erp.artifysols.com` (or a Preview URL; for a protected Preview pass the session cookie in `SECURITY_HEADERS_COOKIE`).

## Known limits

- The Vercel Toolbar/comment widget that Vercel injects into Preview deployments for signed-in team members needs `vercel.live` origins and is blocked by this policy. It affects Previews only and is harmless; production is unaffected. Do not widen the policy for it.
- The policy is enforcing, not report-only. If a browser-specific violation appears in production, the quickest safe response is to revert the `headers` block in `vercel.json` (one commit) and fix forward.
