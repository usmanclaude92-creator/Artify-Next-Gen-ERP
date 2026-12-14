# AFE Technology Stack Modernisation: Stage One Compatibility Assessment

Date 2026-12-14 · Repository commit `9d80fc8` (unchanged) · **Assessment only: no repository file, dependency or setting was changed.** All upgrade trials ran in a throwaway copy of `HEAD` (evidence: `evidence/dry-run-log.txt`, `evidence/vite8-config-change.txt`). Awaiting owner approval before Stage Two.

## 1. Verified current stack

| Item | Current | Evidence |
| --- | --- | --- |
| Node.js | Vercel project **24.x**; local and CI **22.23.x** (CI `setup-node: 22`) | Vercel API; `node -v`; `ci.yml` |
| Bun | 1.4.4 locally (latest 1.4.5); CI `setup-bun@v2` **unpinned**; lockfile `bun.lock` | `bun --version`; `npm view bun` |
| React / React DOM | 19.2.8 | `bun.lock` |
| TypeScript | 5.8.3 (`~5.8.2`) | `bun.lock` |
| Vite / plugin-react | 6.4.3 / 5.2.0 | `bun.lock` |
| Tailwind CSS / `@tailwindcss/vite` | 4.3.3 | `bun.lock` |
| Vitest / jsdom | 3.2.7 / 30.1.3 | `bun.lock` |
| Fastify, `@fastify/cors`, `@fastify/helmet` | 5.12.9, 11.4.3, 13.2.1 | `bun.lock` |
| Drizzle ORM / Kit | 0.45.4 / 0.31.11 | `bun.lock` |
| PostgreSQL | 17.12 (Supabase Ecosystem, empty); CI tests 16 | Supabase API; `ci.yml` |
| ESLint | **Not used.** `npm run lint` is `tsc --noEmit` | `package.json` |
| Deprecated direct dependencies | None (checked `npm view … deprecated`) | registry |

## 2. Compatibility table

Risk: Low / Medium / High. "Dry-run" = result in the throwaway copy.

| Package | Current | Proposed | Status | Breaking changes | Code changes required | Risk | Recommended action |
| --- | --- | --- | --- | --- | --- | --- | --- |
| React, React DOM | 19.2.8 | **19.3.1** | Compatible | None expected (same major) | None | Low | Upgrade (Step A). Dry-run: lint, 100 tests, build pass |
| @types/react, @types/react-dom | 19.3.0 / 19.x | 19.3.3 / 19.3.0 | Compatible | None | None | Low | Upgrade (Step A) |
| Tailwind CSS and `@tailwindcss/vite` | 4.3.3 | **4.3.5** | Compatible (peer vite 5–8) | None | None | Low | Upgrade (Step A) |
| recharts | 3.10.1 | 3.11.3 | **Conditional** | On Vite 6 the `charts` chunk grows 120.1 → 137.8 KB gzip and fails the 130 KB budget; on Vite 8 with the new chunk config it is 132.5 KB and passes | None, but must move together with Vite 8 | Medium | Upgrade **with** Step B, not before |
| Vite | 6.4.3 | **8.4.2** | Compatible with one config change | Rolldown replaces Rollup/esbuild; `rollupOptions` → `rolldownOptions`; function-form `manualChunks` deprecated (without migration initial JS = **281.4 KB gzip, budget 200 → fails**); Node ≥ 20.19 / 22.12 (met) | `vite.config.ts` build chunking block only (`codeSplitting.groups`); nothing in `src/` | Medium | Upgrade (Step B). Dry-run with the change: initial JS **152.8 KB**, 11 e2e pass, build 6 s → 0.9 s |
| @vitejs/plugin-react | 5.2.0 | **6.3.1** | Compatible (peer vite ^8) | Uses Oxc instead of Babel; optional React-compiler plugins | None | Low | Upgrade with Vite (5.2.0 would also run on Vite 8) |
| Vitest | 3.2.7 | **5.1.2** | Compatible; **required** for Vite 8 | Vitest 3 depends on Vite ≤ 7; v5 needs Node ^22.12 / 24 / ≥ 26 | None | Low–Medium | Upgrade with Vite. Dry-run: 100 web + 44 API + 10 domain tests pass, none changed. Clears the 2 critical advisories (tinypool) |
| jsdom | 30.1.3 | 31.3.0 | Compatible | Needs Node ≥ 22.22.2 (met) | None | Low | Upgrade with Vitest; pin CI Node ≥ 22.22 |
| esbuild | 0.25.12 | 0.28.2 | Compatible | Vite 8 optional peer is ^0.27 \|\| ^0.28 | None; API bundle builds (2.8 MB) | Low | Upgrade with Vite |
| TypeScript | 5.8.3 | **7.0.2** (native compiler) | **Compatible with two changes** | (1) Default `strict` becomes true → **49 errors** in app code; setting `"strict": false` explicitly (today's effective behaviour) leaves 14 errors. (2) TS 7 has **no classic JavaScript API**: `src/test/pureUpdaters.test.ts` uses `ts.createSourceFile` and fails (14 errors). API workspace (strict) passes with 0 errors. Typecheck 23–27 s → **2 s** | Root `tsconfig.json`: add `"strict": false`; `pureUpdaters.test.ts`: take the TS API from an aliased `typescript@5.9` devDependency (or rewrite the guard). No other source change | Medium | Owner choice: **7.0.2 with those two changes**, or **5.9.3** (latest 5.x: 0 errors, no changes). TS 6.0.3 is not worth adopting (35 errors) |
| Fastify | 5.12.9 | none | Already latest 5.x | Fastify 6 is alpha only | — | — | **Retain** |
| @fastify/cors, @fastify/helmet | 11.4.3, 13.2.1 | none | Already latest | — | — | — | **Retain** |
| drizzle-orm, drizzle-kit | 0.45.4, 0.31.11 | none stable | Already latest stable | 1.0 is beta/rc only | — | — | **Retain** (revisit at 1.0 stable) |
| @electric-sql/pglite | 0.3.16 | 0.6.3 | Not assessed as safe | 0.x minor jumps; embedded Postgres engine used by all API tests | Unknown | Medium | **Retain**; separate task |
| pg, zod, jose, tsx | 8.23.1, 4.6.7, 6.3.1, 4.23.16 | same | Already latest | — | — | — | **Retain** |
| lucide-react | 0.546.0 | 1.91.0 | Major jump | Icon renames possible; `navIcons.ts` has a guard test | Unknown | Medium | **Retain** (no technical reason, rule 6) |
| motion | 12.43.0 | 15.0.2 | Major jump | API changes possible | Unknown | Medium | **Retain** |
| @playwright/test, @axe-core/playwright | 1.63.0, 4.10.2 | 1.66.0, 4.14.1 | Pinned by design | Chromium in the cloud container matches 1.63.0 | — | — | **Retain** (CLAUDE.md rule) |
| @testing-library/react, dom | 16.3.3, 10.4.2 | same | Already latest | — | — | — | **Retain** |
| @types/node | 22.20.1 | 24.x | Compatible (peers accept ≥ 22) | None | None | Low | Upgrade to match Node 24 |
| Node.js | 22 (local, CI); 24.x (Vercel) | **24 LTS** | Compatible | None | CI `node-version: 24`; optional `engines` | Low | Align CI. Dry-run on Node 24.24.0: Vite 8 build and 100 tests pass |
| Bun | 1.4.4 | 1.4.5 | Compatible | None | Pin `bun-version` in CI | Low | Pin; frozen-lockfile installs passed at every step |
| @google/genai | 2.4.0 (unused) | — | Unused | — | — | Low | **Remove** (clears the ws and protobufjs advisories) |
| autoprefixer | 10.5.4 (unused, no PostCSS config) | — | Unused | — | — | Low | Remove (likely clears the remaining `source-map-js` high; verify) |

## 3. Dry-run results (throwaway copy)

| Stage | Lint | Web tests | API / domain | Build | Size budget | e2e | Audit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Baseline | pass | 100 | 44 / 10 | pass | pass (146.9 KB) | 11 (12 skipped) | 15 (2 critical, 3 high) |
| A: React, Tailwind, recharts | pass | 100 | pass | pass | **fail** (charts 137.8 > 130) | — | — |
| B: Vite 8 stack, unchanged config | pass | 100 | 44 / 10 | pass (0.9 s) | **fail** (initial 281.4 > 200) | 11 | **5** (2 high, 2 moderate, 1 low) |
| B: Vite 8 stack with chunk config | pass | 100 | 44 / 10 | pass | **pass (152.8 KB)** | **11** (12 skipped) | 5 |
| C: TypeScript 7.0.2 | web **49 errors** (14 with `strict:false`); API pass | — | — | — | — | — | — |
| C: TypeScript 5.9.3 | 0 errors | — | — | — | — | — | — |
| Node 24.24.0 | — | 100 | — | pass | — | — | — |

Remaining advisories after Step B: `ws` (high) and `protobufjs` (from the unused `@google/genai`), `source-map-js` (high, via autoprefixer chain) and an old nested `esbuild` (moderate, dev-only, via drizzle-kit). Removing the two unused packages should clear most of them (to verify in Stage Two).

## 4. Recommended Stage Two order

1. **Step A (patches):** React/React DOM 19.3.1, `@types/react*`, Tailwind 4.3.5, `@types/node` 24, CI Node 24 and pinned Bun. Do **not** bump recharts yet.
2. **Step B (Vite 8):** Vite 8.4.2, plugin-react 6.3.1, Vitest 5.1.2, jsdom 31.3.0, esbuild 0.28.2, recharts 3.11.3, and the `vite.config.ts` chunking change. One logical commit; full regression suite after it.
3. **Step C (TypeScript):** 7.0.2 with explicit `strict: false` and the TS-API alias for one test (**needs your decision**), otherwise 5.9.3.
4. **Step D (tooling/hygiene):** remove `@google/genai` and `autoprefixer`; add `bun audit` (non-blocking) to CI; confirm CI uses `bun install --frozen-lockfile` (already true).

## 5. Risks and notes

- **Vercel installs with npm, not bun** (open item from Phase 0, T-01): until the install command is aligned, Vercel resolves versions from `package.json` ranges rather than `bun.lock`, so a Vercel Preview of the upgrade branch is the real compatibility test. Preview needs your action only if the install command is changed (settings stay untouched by me).
- Moving TypeScript to strict mode (49 errors, mostly optional-field dereferences) is a separate hardening task, not part of this upgrade.
- Vitest 5 prints a jsdom performance hint; no failure.
- Not verified here: Vercel Preview build (no branch/preview exists yet), Node 26 (Active LTS since 2026-10-28; Node 24 is in maintenance until 2028-04-30, Node 22 until 2027-04-30), pglite 0.6, lucide 1.x, motion 15.

## 6. Rollback (for Stage Two)

All work on a dedicated branch (for example `chore/stack-modernisation`), one commit per step (A, B, C, D). Revert by `git revert <step commit>` or resetting the branch; `main` and production stay untouched until you approve a merge. `bun.lock` changes with each step and is restored by the revert.

## 7. Decisions for the owner

1. Approve Stage Two in the order above.
2. TypeScript: **7.0.2** (with `strict: false` kept explicit and one test adapted) or **5.9.3** (no changes).
3. Remove the unused `@google/genai` and `autoprefixer`.
4. Retain pglite, lucide-react, motion, Playwright and axe at their current versions.
5. Align CI to Node 24 and pin Bun 1.4.5.
