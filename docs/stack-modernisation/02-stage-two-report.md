# AFE Stack Modernisation: Stage Two Report

Date 2026-12-14 · Branch `chore/stack-modernisation` (from `main` at `bda8634`) · Not merged, not deployed. Vercel production settings were not touched.

> **Update, Stage Three Task 2 and 3:** the install step is now set in `vercel.json` (`"installCommand": "bun install --frozen-lockfile"`, commit `9b49a74`) and a fresh Preview of this branch built READY (`dpl_3EJuk1QXH7PkC1EUCET3GsSDcsiw`, Bun 1.3.14, 582 packages at the locked versions, Vite 8.4.2 build). Sections 6 and 7 below are kept as the dated record of the investigation: the npm install, the Preview A failure and the open owner actions they describe are **superseded** by this update. Production is unchanged until this branch is merged with owner approval.

## 1. Result

All approved upgrades are applied on the branch and the complete regression passes on **Node 24.24.0** (and on Node 22.23 for the intermediate groups). Initial bundle **152.8 KB gzip** (budget 200). **Preview A (this branch on Vercel) FAILED at the install step** with an npm `ERESOLVE` peer-dependency conflict caused by Vercel's restored build cache (reproduced locally, section 7). **Preview B (same code, Vercel install switched to `bun install --frozen-lockfile`) is READY**, so the upgrade is verified on Vercel **only with the Bun install command**; the current npm install path still fails. Do not merge until the install command is changed (section 7).

## 2. Exact versions (from `bun.lock`)

| Package | Before | After | Notes |
| --- | --- | --- | --- |
| react / react-dom | 19.2.8 | **19.3.1** | |
| typescript | 5.8.3 | **5.9.3** | `tsconfig` strictness unchanged (see section 8) |
| vite | 6.4.3 | **8.4.2** | Rolldown |
| @vitejs/plugin-react | 5.2.0 | **6.3.1** | |
| vitest | 3.2.7 | **5.1.2** | |
| jsdom | 30.1.3 | **31.3.0** | |
| esbuild | 0.25.12 | **0.28.2** | |
| tailwindcss, @tailwindcss/vite | 4.3.3 | **4.3.5** | |
| recharts | 3.10.1 | **3.11.3** | upgraded together with Vite 8 |
| @types/react, @types/react-dom | 19.3.0 / 19.x | 19.3.3 / 19.3.0 | |
| @types/node | 22.20.1 | **24.19.5** | matches Node 24 |
| Node.js (CI workflows) | 22 | **24** | Vercel project was already 24.x |
| Retained unchanged | | | fastify 5.12.9, drizzle-orm 0.45.4, drizzle-kit 0.31.11, pg 8.23.1, zod 4.6.7, jose 6.3.1, @electric-sql/pglite 0.3.16, lucide-react 0.546.0, motion 12.43.0, @playwright/test 1.63.0, tsx 4.23.16 |

Package manager: Bun, `bun.lock` maintained; `bun install --frozen-lockfile` passes.

## 3. Changed files (6)

`package.json`, `bun.lock`, `vite.config.ts` (build chunking only: `rollupOptions.output.manualChunks` → `rolldownOptions.output.codeSplitting.groups`, same two groups), `.github/workflows/ci.yml` and `update-screenshots.yml` (Node 24; corrected a misleading comment), `CLAUDE.md` (stack line and chunking note). No source file under `src/`, `apps/` or `packages/` changed. Commits: `a318e25` (React, Tailwind, types), `488aecb` (TypeScript), `e5f841a` (Vite 8 group), `726452e` (CI and docs).

## 4. Test results (before → after)

| Check | Baseline | After (Node 24.24.0) |
| --- | --- | --- |
| TypeScript (`npm run lint`) | pass | pass |
| API and domain typecheck (`lint:api`) | pass | pass |
| Frontend tests | 100 | **100** |
| API tests | 44 | **44** |
| Domain tests | 10 | **10** |
| End-to-end (Playwright, includes all 17 modules opening and route/navigation checks) | 11 pass, 12 skipped | **11 pass, 12 skipped** |
| Production build | 6 s | pass, **about 1 s** |
| Bundle size check | pass, 146.9 KB | **pass, 152.8 KB** (initial JS, 4 files) |
| `bun install --frozen-lockfile` | pass | pass |
| Dev server (`vite`, Node 24) | n/a | GET `/`, `/src/main.tsx`, `/src/App.tsx` and `/m/hr/employee-lifecycle` all 200; 0 errors in log |
| Dependency audit | 15 (2 critical, 3 high, 8 moderate, 2 low) | **5 (2 high, 2 moderate, 1 low)**; no critical |

No test was deleted, skipped or weakened. Test counts are identical.

**Bundle detail (gzip):** initial JS 152.8 KB (index 85.8 + react-vendor 65.8 + 2 small); `charts` chunk 128.2 KB against its own 130 KB budget (margin 1.8 KB, thin; it was 120.1 KB on recharts 3.10.1); largest module chunk Banking 55.3 KB (budget 80). Without the chunking change in `vite.config.ts` the initial JS would be 281.4 KB and the budget would fail.

**Warning introduced by Vite 8 (not an error):** builds and tests print `Your Vite config uses features unsupported by configLoader: 'native' … __dirname`. It is a notice for a future Vite major; `import.meta.dirname` is the replacement (one line in `vite.config.ts` and one in each `vitest.config.ts`). Not applied because it is not required now; needs your go-ahead.

## 5. The five remaining vulnerabilities (all verified in a throwaway copy, nothing applied)

| # | Package (installed) | Severity | Reached through | Production exposure | Remediation options and tested effect |
| --- | --- | --- | --- | --- | --- |
| 1 | `ws` 8.21.3 | **High** (memory exhaustion DoS) | `@google/genai` (unused) | None: package is never imported | Remove `@google/genai`: clears 1, 2, 3 (tested; build and tests unaffected) |
| 2 | `protobufjs` 7.6.5 | Moderate | `@google/genai` | None | Same as 1 |
| 3 | `protobufjs` 7.6.5 | Low | `@google/genai` | None | Same as 1 |
| 4 | `source-map-js` 1.2.1 | **High** (event-loop DoS on crafted source maps) | `@tailwindcss/node`, dev tooling | Build time only | `bun update source-map-js` (in-range, 1.2.1 → 1.3.0): clears it (tested) |
| 5 | `esbuild` 0.18.20 | Moderate (any website can query esbuild's dev server) | `drizzle-kit` → `@esbuild-kit/*` (pinned `~0.18.20`) | None; developer tool only, esbuild's serve mode is not used | (a) accept until drizzle-kit 1.0 stable; (b) `overrides: { esbuild: "^0.28.2" }`: clears it, and `drizzle-kit generate`, 44 API tests and the build still pass in the copy, but it forces a nested pin across majors, so **not applied** |

Combined effect of options 1 + 4 + (5b) in the copy: **0 vulnerabilities**; 1 + 4 only: 1 moderate. None of these can be reached from the deployed browser app or the API. Approving 1 and 4 is low risk; 5b is your call.

## 6. Why Vercel installs with npm (investigation)

- Every deployment log shows `Running "install" command: npm install` with **no** lockfile-detection line, even though the repository contains only `bun.lock` and no `package-lock.json`.
- Vercel's documentation says a detected `bun.lock` installs with Bun 1 by default ([package managers](https://vercel.com/docs/package-managers)), so Bun is expected unless something overrides it.
- The project's Install Command setting is **not readable** through the API I can use. The most probable cause is an Install Command override in the project settings (Settings → Build and Development Settings → Install Command). A detection issue is the less likely alternative. **Not verified.**
- Consequence: production resolves versions from `package.json` ranges, not `bun.lock`. A local simulation (clean copy, `npm install` with no lockfile, Node 24) installed the same major versions (React 19.3.1, Vite 8.4.2, Vitest 5.1.2, TypeScript 5.9.3, recharts 3.11.3), built successfully, but its `charts` chunk was 131.7 KB (budget 130) because npm picks different transitive versions than `bun.lock`. The size check is not part of the Vercel build, so it would not fail the deployment, but it shows the drift.

## 7. Vercel Preview A result and strategy (no production change)

**Preview A, deployment `dpl_FjWw2PTAjTsWf33g4Q7YkNVeTFmL` (commit `c8ce7ff`): ERROR.** Log: `Restored build cache from previous deployment` → `Running "install" command: npm install` → `npm error ERESOLVE … Found: @vitejs/plugin-react@5.2.0 … Conflicting peer dependency: vite@8.4.2 … peer vite@"^8.0.0" from @vitejs/plugin-react@6.3.1`. No `--force` or `--legacy-peer-deps` was used.

**Cause (reproduced locally):** Vercel restores the previous deployment's `node_modules` (old stack: Vite 6.4.6, plugin-react 5.2.0). With no lockfile for npm, `npm install` starts from that existing tree, which pins Vite 6 and conflicts with the new peer requirement `vite@^8`. Reproduction in a scratch copy: install the old stack with npm, overlay the new `package.json`, run `npm install` → the same `ERESOLVE`. Remedies tested the same way: `rm -rf node_modules && npm install` passes (clean install), and `bun install --frozen-lockfile` over the stale tree passes (installs Vite 8.4.2, plugin-react 6.3.1, React 19.3.1).

**Impact:** merging this branch to `main` would hit the same failure on the production build (production would stay on the last READY deployment, but the pipeline would be broken).

**Remedies (owner choice):**
1. *Short term:* redeploy the Preview without the build cache (Vercel dashboard → Deployments → Redeploy → untick "Use existing Build Cache"). A clean `npm install` works, but the next dependency change can hit the same conflict again.
2. *Recommended:* make Vercel install with the repository's package manager and lockfile, `installCommand: "bun install --frozen-lockfile"`, which also ends the version drift in section 6. This is either the dashboard Install Command override being switched off (if Vercel then picks Bun by itself) or a `vercel.json` entry. It must first be proven on a Preview.
3. **Preview B (pushed, result below):** throwaway branch `preview/bun-install-test` = this branch + `vercel.json` with `installCommand: "bun install --frozen-lockfile"`. Never merged unless you decide to.

**Preview B result, deployment `dpl_GBdLFhQVGh2SjK7fb2cFWVsK9fM3` (commit `fbaa23f`): READY.**
- Log: `Restored build cache` (the same stale cache) → `Running "install" command: bun install --frozen-lockfile` → `bun install v1.3.14` → **582 packages installed [1.54s]** at the exact locked versions (react 19.3.1, vite 8.4.2, @vitejs/plugin-react 6.3.1, vitest 5.1.2, recharts 3.11.3, typescript 5.9.3, tailwindcss 4.3.5, esbuild 0.28.2) → `vite v8.4.2 building client environment for production` → 2709 modules transformed → READY.
- Bun is available in the Vercel build image, and a stale cache does not break it. The `__dirname` notice appears in the Vercel log as expected (warning only).
- SPA routing and fallback on the Preview (fetched through Vercel's authenticated fetch): `/m/hr/employee-lifecycle/lifecycle-proc/tx-disciplinary-mgmt` and `/ai` both return HTTP 200 with the application shell (the `vercel.json` rewrite works); the shell preloads `rolldown-runtime`, `react-vendor` (same hash as the local build, `react-vendor-Bss6qGM2`) and the index chunk.
- Not covered by the Preview check: JavaScript execution of every route on Vercel (the 11 end-to-end tests, including all 17 modules and the route checks, ran locally against the identical build; the Preview is SSO-protected).

**Owner actions now:** (1) choose how Vercel installs: set `installCommand` to `bun install --frozen-lockfile` (in `vercel.json`, which I can add to the upgrade branch on your approval, or by switching the dashboard override off); (2) tell me whether the dashboard Install Command is overridden; (3) only then approve merging the upgrade branch to `main`. The throwaway branch can be deleted afterwards.

### Original strategy

1. **Preview A (as-is):** push the branch `chore/stack-modernisation`. Vercel builds a Preview automatically with the current project settings (`npm install`, Node 24). This verifies the upgrade under the real pipeline. Preview URLs are SSO-protected, so viewing them needs the owner's Vercel login; I can read the build status and logs. Production and the `erp.artifysols.com` alias are not affected.
2. **Preview B (optional, throwaway branch):** a branch with `vercel.json` `{"installCommand": "bun install --frozen-lockfile"}` to prove Bun and the frozen lockfile work on Vercel. It is never merged unless you decide to.
3. **Owner action required:** (a) approve pushing the branch (and Preview B if wanted); (b) open Project Settings → Build and Development Settings and tell me whether Install Command is overridden; if it is, switch the override off (or approve the `vercel.json` route) after Preview B succeeds; (c) approve merging only after Preview A is READY.

Status today: **branch pushed; Preview A (npm) FAILED; Preview B (Bun frozen install) READY; the upgrade is verified on Vercel only with the Bun install command. Production settings unchanged.**

## 8. Notes and risks

- **TypeScript strictness:** the web `tsconfig.json` has never set `strict` (effective behaviour is non-strict); `apps/api` and `packages/domain` are strict. I changed neither and did **not** add `strict: false` or enable strict. TypeScript 5.9.3 reports 0 errors with the unchanged settings. Enabling strict on the web app would produce about 49 errors (found in Stage One) and is a separate task.
- `charts` chunk margin is 1.8 KB under bun-locked versions; a future recharts or d3 bump may need a budget decision (I did not change any budget).
- Not upgraded by decision: pglite, lucide-react, motion, Playwright, axe.
- Vitest 5 prints a jsdom performance hint; no failures.

## 9. Rollback

- Nothing is merged: `main` and production are unchanged. To abandon the work: delete the branch (`git branch -D chore/stack-modernisation`, and `git push origin --delete chore/stack-modernisation` if pushed).
- After a merge: `git revert -m 1 <merge commit>` (or revert the four commits `726452e e5f841a 488aecb a318e25` in that order) and run `bun install --frozen-lockfile`. `bun.lock` and `package.json` return to Stage One versions (React 19.2.8, Vite 6.4.3, Vitest 3.2.7, TypeScript 5.8.3).
- Vercel: roll back to the previous READY production deployment in the dashboard (no settings involved).
