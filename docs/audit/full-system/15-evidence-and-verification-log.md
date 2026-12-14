# 15 — Evidence and Verification Log

Audit date: 2026-12-14 · Commit audited: `8debb6d` (HEAD of `main`, pushed) · Working tree unchanged except the new files under `docs/audit/full-system/`.

## 1. Audit conduct

- **No source code, configuration, database, schema or production setting was changed.** Existing files were not deleted, renamed or overwritten. The only repository additions are the reports and `evidence/` in this folder.
- Temporary artefacts (a probe folder under the git-ignored `test-results/`, local preview servers on ports 4173/3111/3999) were created and removed; servers were stopped by process id. `dist/` was rebuilt (git-ignored).
- Vercel was accessed **read-only** (project, deployments, build events). No environment variables, secrets or credentials were read or printed. No penetration or destructive testing was performed.
- Scripts and raw results are kept in `evidence/` (section 6). The scripts contain absolute paths from the audit session (the `SP` scratchpad folder and `/home/user/Artify-Next-Gen-ERP`); adjust those, and the preview port, to re-run them.

## 2. Commands and checks

| ID | What was done | Result (summary) | Used by |
| --- | --- | --- | --- |
| C-01 | Searched the working tree, all branches, git history and deleted files for the module-hierarchy document, the 18-phase roadmap and acceptance criteria (by file name and content) | Not found; only a deleted AI-Studio README exists | 02, 14 |
| C-02 | Searched source for `phase:` labels and "Phase N" text | Every navigation node carries "Phase 2 — System Management" … "Phase 18 — Compliance, Risk & Audit"; top bar shows "Phase 1 Architecture Active" | 02 |
| C-03 | Bundled `erpHierarchy.ts` with esbuild and extracted the hierarchy (`evidence/scripts/hier.mjs`) | 795 items: 17 L1 / 124 L2 / 129 L3 / 525 L4; no duplicate ids or codes; child codes prefixed by parent | 04 |
| C-04 | Round-tripped every item through `routeUrl.ts` (path → state → path) | 795/795 | 04, 14 |
| C-05 | `npm run build` | Success | 10 |
| C-06 | Playwright crawl of all 795 routes on a local `vite preview` (`crawl.cjs`): page errors, error panel, placeholder wording, rendered text captured | 795 loaded; 0 page errors; 3 error-panel routes (HR 09.07.01.03/.04/.05); 1 placeholder-wording page (03.05.01.04) | 02–04, 12 |
| C-07 | Word-shingle Jaccard similarity of each L3/L4 page against its parent route (`analyze.mjs`) | L3: 115/129 same as parent; L4: 416/525 same, 109 distinct; 12 modules with no distinct L4 screen | 04, 12 |
| C-08 | Searched each item name in its module's UI source (`names.mjs`) | 304 exact, 218 strong, 3 weak, 0 none | 04 |
| C-09 | Tab sweep: opened all 124 areas, clicked every tab (`tabsweep.cjs`; 120 tab bars, 430 tabs) | One area crashes: HR Employee Lifecycle (tabs "Disciplinary Registry", "Separation & EOSB Gratuity") | 03, 10, 12 |
| C-10 | Targeted HR click test (`hrclick.cjs`) and source read of `EmployeeLifecycleView.tsx` (~414 `disc.warningLevel.replace`, ~469 `sep.status.replace`) | Disciplinary crash root cause confirmed (optional `warningLevel` absent in seed); separation crash cause unconfirmed | 12 (F-007) |
| C-11 | Six behavioural probes on the unmodified Finance store in a throwaway Vitest file (P1–P6), then deleted | Unbalanced voucher posted; closed-period posting accepted; no roll-up; caller base amount used; negative lines accepted; no reversal action. The probe file is not preserved (it lived under git-ignored `test-results/`); inputs and outputs are in report 07 §3 | 07, 12 |
| C-12 | Scans for AI use: `@google/genai`, `GoogleGenAI`, model endpoints, AI component source, `metadata.json` | 0 imports of the SDK; 7 UI-only AI experiences; no secrets | 08 |
| C-13 | Scans for secrets, `dangerouslySetInnerHTML`, `eval`/`new Function`, `localStorage` keys, `vercel.json` headers, API session/policy code | No secrets; one whitelisted `new Function`; 67 key families; no security headers in `vercel.json`; implicit admin role in `session.ts:72` | 09, 12 |
| C-14 | `bun audit` (`evidence/results/bun-audit.txt`) | 15 vulnerabilities: 2 critical, 3 high, 8 moderate, 2 low | 09, 12 |
| C-15 | `npm run lint`; `npm test`; `npm run lint:api`; `npm run test:api`; `npm run size` (`evidence/results/suites.txt`) | All pass: 18 files/95 tests; API 44/44 (3 files); domain 10/10; initial JS 146.9 KB gzip vs 200 | 10 |
| C-16 | `npm run e2e` (`evidence/results/e2e.txt`) | 11 passed, 12 skipped (no visual baselines) | 10 |
| C-17 | Import-graph resolver over the 243 TypeScript files in `src/modules`; resolved relative and `@/` imports; counted imports crossing module folders; searched for store hooks and data used outside their module | **0 cross-module edges** | 06, 12 |
| C-18 | Vercel MCP (read-only): `list_projects`, `list_deployments`, `list_deployment_events` for the failed builds; re-listed at the end of the audit | Production = `a80940c` (READY); `8ae74ef` and `8debb6d` ERROR with `EUNSUPPORTEDPROTOCOL … workspace:*`; install command `npm install` | 11, 12 |
| C-19 | Playwright crawl of 141 production routes (all L1 and L2) on https://erp.artifysols.com (`crawl-prod.cjs`) | 141 ok, 0 page errors, 0 error panels; A7/A12 markers present | 11 |
| C-20 | `curl -I` of the production site and of `/healthz`, `/openapi.json`; hash comparison of production vs local bundles | HSTS only; API paths return SPA HTML; asset hashes differ | 09, 11 |
| C-21 | Scoring (`score.mjs` → `evidence/results/scores.json`) from C-06–C-10 and code evidence | See report 03 and section 4 below | 02, 03, 01 |
| C-22 | GitHub Actions status for `8debb6d` | Both jobs green (web; API including PostgreSQL 16) | 10 |

## 3. Errors and corrections during the audit (for transparency)

- A shell cleanup loop that matched its own command line terminated the audit shell (exit 144); redone matching only `node` processes by id.
- The first tab-sweep detector mis-tested button types (`b.type` is never `submit` for untyped buttons); corrected to `getAttribute('type')` and the sweep re-run. Reported tab results are from the corrected run.
- `dist/` was rebuilt while a sweep ran; the HR crash found earlier was re-verified afterwards (C-10).
- A probe config could not resolve `@vitejs/plugin-react` from the scratchpad, so the probe ran from the git-ignored `test-results/audit-probe/`, then was removed.
- Starting a throwaway local PostgreSQL server was declined by the sandbox. The real-PostgreSQL evidence is CI's PostgreSQL 16 job on `8debb6d`, not a local run.
- During report writing, figures were cross-checked against the repository (file sizes, table list, budget, test counts); initial-bundle size is quoted as 146.9 KB gzip (the figure from the final `npm run size`).

## 4. Scoring method (assumptions disclosed)

No approved acceptance criteria exist, so weights are the auditor's assumption and are shown in report 03.

- **Production scope:** UI 25 + business logic 20 + backend 20 + database 15 + integration 10 + testing 10 points.
- **Prototype scope:** UI 50 + business logic 30 + testing 20 points.
- Item credit comes from the evidence tiers in report 04: A (distinct, named screen, loads) full UI credit; B (parent screen shows) partial; C weak; D crash zero; E (production-grade end to end) none exist.
- The two lenses are **reported separately and never combined**. The headline percentages (34.2% production scope, 62.3% prototype scope, item-weighted over 17 modules) are estimates of effort completed against an assumed scope, not a measure of release readiness.

## 5. Not verified / limits

| Area | Why |
| --- | --- |
| Approved requirements, acceptance criteria | Do not exist in any accessible source |
| Vercel environment variables, team access, DNS, runtime logs | Console access beyond read-only deployment queries not used |
| Real PostgreSQL run in this session | Sandbox declined a local server; CI evidence used |
| Business correctness of VAT, AP/AR, bank, FX, depreciation, payroll, MRP | No tests exist; not probed beyond the six Finance probes |
| Browser/device matrix | Chromium only |
| Load, soak, failover, backup restore | None exist to run |
| Authenticated and penetration testing | No accounts exist; out of audit scope |
| Quality of every L4 screen's data logic | Verified at UI level (tiers), not by transaction-level testing |

## 6. Evidence files in this folder

- `evidence/scripts/`: `hier.mjs` (C-03), `crawl.cjs` (C-06), `crawl-prod.cjs` (C-19), `analyze.mjs` (C-07), `names.mjs` (C-08), `tabsweep.cjs` (C-09), `hrclick.cjs` (C-10), `score.mjs` (C-21).
- `evidence/results/`: `crawl-summary.json`, `tabsweep.json`, `scores.json`, `store-metrics.json`, `bun-audit.txt`, `suites.txt`, `e2e.txt`.
- Large raw crawl dumps (about 2 MB) were not copied; they can be regenerated with the scripts.
- The 795-row hierarchy register and per-item evidence are in report 04.
