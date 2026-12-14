# 05. Functional and technical acceptance criteria

## Approval status

**No owner-approved functional or phase acceptance criteria exist in the repository** ([10](10-source-register-and-gaps.md)).
Everything below is either a technical gate that is already enforced in code (VERIFIED) or a criterion proposed in a plan
or audit (PROPOSED). Proposed criteria become binding only when the owner approves them (decision D-01).

## Technical acceptance (enforced today)

| Criterion | Level | Enforced by |
| --- | --- | --- |
| Typecheck passes (`npm run lint`, `npm run lint:api`) | VERIFIED | CI |
| Unit and smoke tests pass; every module runner renders and every tab opens | VERIFIED | `npm test`, `src/test/modules.smoke.test.tsx` |
| API and domain tests pass on the embedded database and on PostgreSQL 16 | VERIFIED | CI `API` job |
| Production build passes; initial JavaScript ≤ 200 KB gzip | VERIFIED | `npm run build`, `npm run size` |
| End-to-end suite passes (navigation, deep links, theme, Arabic, dialogs, search, axe: no critical or serious findings, security headers, Finance posting) | VERIFIED | `npm run e2e`, CI |
| Lockfile is Bun's only lockfile and installs frozen | VERIFIED | CI, Vercel `installCommand` |
| Money is never a JS number in the API; compared with `compareDecimal` | VERIFIED | ADR 0001, `packages/domain` |
| Every state change writes an append-only audit row in the same transaction | VERIFIED (API, companies only) | `apps/api` tests, database triggers |
| Production sends CSP (no `unsafe-inline`/`unsafe-eval`), `frame-ancestors 'none'`, nosniff, referrer, permissions, COOP, HSTS | VERIFIED | `src/test/securityHeaders.test.ts`, `e2e/security-headers.spec.ts` |
| Posted journals are never edited or deleted; balanced, open period, active accounts | VERIFIED (front-end store) | `src/test/financeValidation.test.tsx` |
| Light and dark themes, mobile width, WCAG AA text contrast | VERIFIED as team rule | `CLAUDE.md`, axe e2e |

## Proposed module "definition of done"

Source: `docs/DEVELOPMENT_PLAN.md` section 8. **PROPOSED.**

1. All store functions of the module are backed by API endpoints; no mock data on the `http` path.
2. Every financial document posts through the posting engine and balances.
3. Approval, segregation-of-duties and period-lock rules are enforced on the server.
4. Unit tests for domain rules, API integration tests on PostgreSQL, Playwright tests for the main flows.
5. Works in both themes and in Arabic right-to-left.
6. Audit rows for every state change.
7. Demo tenant seeds updated.

## Proposed functional acceptance by wave

Source: `docs/DEVELOPMENT_PLAN.md` section 8. **PROPOSED**; the business rules behind each (tolerances, VAT treatment, WPS format) are DECISION NEEDED and must be validated with accounting and Omani regulatory advisers.

| Wave | Acceptance statement |
| --- | --- |
| 1 Finance | The trial balance always balances; statements reconcile to the ledger to the baisa; a posted journal can only be reversed |
| 2 Procure-to-Pay | An invoice failing 3-way match cannot post without an authorised override; AP subledger reconciles to its control account |
| 3 Order-to-Cash | AR subledger reconciles to its control account; credit-limit holds enforced on the server |
| 4 Treasury | A bank statement imports and auto-matches; unmatched items are listed; reconciled balances match the ledger |
| 5 Inventory and SCM | Stock valuation reconciles to the inventory control accounts |
| 6 Projects and Construction | Project cost reports reconcile to ledger postings by project; IPC, retention and VAT calculate correctly for sample contracts |
| 7 Assets and Budgeting | Depreciation posts per period; purchase orders over budget are blocked or routed per policy |
| 8 HR and Payroll | A payroll run produces a valid WPS file and balanced journals; personal data restricted by role |
| 9 Manufacturing and Quality | A work order consumes stock, produces goods and posts WIP and variances correctly |
| 10 Compliance, BI, Administration | Dashboards match source modules; a VAT return draft ties to output and input VAT accounts |

## Proposed release checklist

`docs/audit/full-system/14-final-acceptance-checklist.md` lists the independent audit's acceptance items with their
status on 2026-12-14 (PASS, PARTIAL, FAIL). It is **PROPOSED** as the release gate (task T-33) and is not a substitute
for owner-approved criteria; its items 1 and 2 (approved hierarchy and roadmap exist) fail until the owner supplies them.

## What "complete" means for a hierarchy item

Not defined by the owner. The audit used evidence tiers A to E ([02](02-module-hierarchy.md) context, audit report 04): a route that renders is not a business function; only tier E (verified end to end on a server with persistence, authorisation and audit) would count, and **0 of 795** items reach it. Adopting this definition is decision D-01.
