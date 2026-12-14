# API rate limiting and trusted proxies (plan T-10, audit F-017)

Applies to `apps/api`. The API is not deployed yet; these are the defaults it will start with.

## Limits

| Limit | Default | Setting | Counted |
| --- | --- | --- | --- |
| Per client IP | 300 requests per 60 s | `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_SECONDS` | Every route except `/healthz`, before authentication (`@fastify/rate-limit`) |
| Per signed-in user | 600 requests per 60 s | `USER_RATE_LIMIT_MAX` | After the token is verified, by token subject, across all addresses |

Over the limit the API answers `429` as `application/problem+json` with `code: "rate_limited"` and a `Retry-After` header (seconds).
Both limits are **in memory**: each API instance counts for itself, so on several instances (or serverless invocations) the effective limit is
per instance. A shared store (for example Redis or the database) is needed for a fleet-wide limit; that is a later decision (D-02).
Sign-in itself happens at Supabase, which has its own rate limits; this API never sees passwords.

## Trusted proxy

`X-Forwarded-For` tells the API the client address only if the operator says a proxy sets it. `TRUST_PROXY`:

| Value | Meaning |
| --- | --- |
| unset or `false` (default) | Trust nobody: the socket address is used. A forged `X-Forwarded-For` cannot dodge the limit or forge the IP in logs |
| a number, for example `1` | Trust that many proxy hops in front of the API (for example one load balancer) |
| a list of IPs or CIDRs | Trust only those proxies |
| `true` | Trust every hop; development only, **refused in production** |

Before putting the API behind Vercel or a load balancer, set the matching hop count; with the default, every user would appear to come from
the proxy's address and share one IP limit.

## Not covered

Per-route stricter limits, bans after repeated failures, a shared counter store, request size and concurrency limits, and an authorised
penetration test (T-32). Tests: `apps/api/src/rateLimit.test.ts`.
