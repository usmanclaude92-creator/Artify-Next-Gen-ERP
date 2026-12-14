# ADR 0002: Front-end router, forms and server-state libraries (task T-12)

Status: **PROPOSED, not accepted.** The owner approves or changes it (register D-25). No dependency was added or removed and no application code changed by this record.

Evidence levels: VERIFIED (read in code or measured here), UNVERIFIED (vendor figure from general knowledge; measure before relying), PROPOSED.

## Context (VERIFIED)

`docs/DEVELOPMENT_PLAN.md` section 4.1 proposed React Router (data routers), react-hook-form with zod, and TanStack Query. None is installed. What the app actually has:

| Concern | Today | Evidence |
|---|---|---|
| Routing | Hand-rolled: `routeUrl.ts` (71 lines) maps `/`, `/ai`, `/m/:module/:area/:process/:transaction` to a route object; `App.tsx` uses `pushState`, `replaceState` and a `popstate` listener; unknown ids fall back to the deepest valid ancestor; covered by `routeUrl.test.ts`, `appRouting.test.tsx`, e2e deep-link tests | `src/navigation/routeUrl.ts`, `src/App.tsx` |
| Forms | A small kit: `FormModal` (11 module files), `FormField` (`TextField`, `SelectField`, `TextAreaField`, `requiredErrors`; only 3 files use it so far). About 107 module files still hold their own `<form>` or `onSubmit` with `useState` | grep of `src/` |
| Tables | `DataTable` (13 module files) | grep |
| Server state | Per-module store (React context) holding all state; the repository layer (`*Repository.ts`) with `mock` and `http` implementations picks the source in `dataSource.ts`; only Finance is on it; `fetchJson` already adds the token, `X-Company-Id` and 401 handling | `src/services/dataSource.ts`, `financeRepository.ts` |
| Bundle | Initial JavaScript is about 157 KB gzip (entry 91.0 plus react-vendor 65.8) against a **200 KB budget**, so about 43 KB of headroom; any module chunk may be up to 80 KB gzip | `npm run build && npm run size` on `main` |
| Schemas | zod 4 is used only in `apps/api`; `packages/domain` has no zod dependency, so "one schema on client and server" does not exist yet | `apps/api/package.json`, `packages/domain/package.json` |

Approximate sizes (UNVERIFIED, gzip): React Router 7 in data-router mode 20 to 30 KB; TanStack Query about 12 KB; react-hook-form about 9 KB plus a resolver; zod 4 about 5 KB for the core and 15 KB or more for typical use. Together they can use all of the headroom, so any adoption must be lazy (inside module chunks) or the budget must be raised by decision.

## Options and decisions (PROPOSED)

### 1. Router: keep the hand-rolled router; extend it; revisit on named triggers
- **Why:** the URL space is a fixed hierarchy of ids from static navigation data, with no loaders, no nested data fetching, no route-level code that React Router would replace, and the code is small and fully tested. React Router would cost 20 to 30 KB for features not yet needed, and a migration touches `App.tsx`, every `onNavigate` caller and the e2e deep-link tests.
- **T-15 (each L3 and L4 URL selects its own screen) is done inside the current mapping:** keep the 4-level path and add an optional fifth segment for a record id (`/m/:module/:area/:process/:transaction/:recordId`) or a `?record=` query, with the same fall-back rule and tests. Decide the record id format with T-13.
- **Revisit (adopt React Router) when any of these becomes true:** route-level data loading with cancellation is needed; nested layouts with independent loading states; more than about three route shapes outside the hierarchy; a requirement for route-based code-splitting that the module registry cannot give.
- **Cost of this choice:** we keep maintaining about 70 lines and their tests; no new dependency, no bundle change.

### 2. Forms: keep the kit now; adopt zod schemas from the API first; add react-hook-form only at the first form that needs it
- **Why:** the kit is adopted by few screens (3 files use `FormField`), so adding a second form library before the kit is used would create two patterns (the repository rule is one pattern per concern). Most current forms are demo-only and local.
- **Proposed rule:** forms that submit to the API (T-13 onward) validate with a zod schema shared from `packages/domain` (add `zod` there when the first schema moves) and show the server's field errors from the problem document.
- **react-hook-form:** adopt only for forms with field arrays or many fields where `useState` becomes hard to keep correct. The first candidate is the multi-line journal entry in Finance (T-16), lazy-loaded inside the Finance chunk. Until then no dependency.
- **Revisit:** when three or more screens need dynamic field arrays, or form state bugs recur.
- **Cost of this choice:** hand-written field state in simple forms; no bundle change now.

### 3. Server state: adopt TanStack Query at T-13, inside the repository layer; keep the stores as the views' interface
- **Why:** it pays off only once real data is fetched, cached, retried and mutated. In mock mode there is nothing to cache. The repository seam already exists, so views keep calling `use<Module>Store()` (rule in `CLAUDE.md`) and the store calls query hooks internally; the migration is per module (T-13 for Module 01, T-16 for Finance), as the plan says.
- **Conditions:** one shared `QueryClient` mounted in `main.tsx` only when `VITE_DATA_SOURCE=http`, so demo mode pays nothing; query keys include the company id (T-08) so a company switch cannot show another company's data, and the cache is cleared on sign-out and on 401; no query result is persisted to `localStorage` (financial data); mutations send an `Idempotency-Key`; loaded lazily with the first module that needs it so the initial bundle stays under budget.
- **Alternative rejected for now:** a hand-written cache in `fetchJson` (less code, but retries, invalidation and optimistic updates would be reimplemented).
- **Cost:** about 12 KB gzip (UNVERIFIED) loaded only in http mode, plus the tests for key scoping.

## Consequences
- No dependency changes today; `bun.lock` is untouched.
- T-13 is the first task that adds a library (TanStack Query, and zod in `packages/domain`) and must keep `npm run size` green, add the tests named above, and keep demo mode unchanged.
- The plan section 4.1 table is superseded by this record once accepted; until then it stays as written.

## Decision requested (register D-25)
Approve, change or defer each: (1) keep the hand-rolled router with the triggers above; (2) kit plus shared zod now, react-hook-form on first need; (3) TanStack Query at T-13, behind the repositories. Also confirm whether the initial-bundle budget (200 KB gzip) stays as is.
