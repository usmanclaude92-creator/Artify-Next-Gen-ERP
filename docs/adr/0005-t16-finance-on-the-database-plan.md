# ADR 0005: T-16 Wave 1, Finance on the database (assessment and plan)

Status: **T-16a APPROVED by the owner (2026-12-15) and built; T-16c built; T-16b and T-16d to T-16h built with recommended
defaults the owner delegated on 2026-12-15 ("use your recommended defaults for Q-3 to Q-11"), register entries D-31 to D-39,
each changeable by the owner.** Nothing has been migrated, deployed or applied to any hosted database. Inspection date
2026-12-15, `main` at `1bd0932`.

**T-16a as built (VERIFIED by tests):** migrations 0007 (tables `gl_accounts`, `journal_entries`, `journal_lines`), 0008 (database
guards: a posted journal and its lines are never changed or deleted, posting requires balanced lines, a period of the same
company that contains the posting date and is open for request handlers, one reversal per journal, no truncation) and 0009
(row-level security and column grants), each with a rollback script in `apps/api/rollback/`. Journal rules in
`packages/domain/src/journal.ts` (same wording as the web app). Service `apps/api/src/finance/ledger.ts` and routes
`apps/api/src/routes/finance.ts`: `GET /v1/finance/accounts`, `/periods`, `/journals`, `/journals/:id`, `/trial-balance`,
`POST /v1/finance/journals` (draft, or create and post), `/journals/:id/post`, `/journals/:id/reverse`; CREATE, POST and REVERSE
permissions, idempotency keys, audit rows in the same transaction. Demo seed `apps/api/src/db/seedFinance.ts`. The web app
uses it with `VITE_DATA_SOURCE=http`: the General Ledger screen creates, posts and reverses through the API; other Finance
screens show demo data and cannot post. Tests: `apps/api/src/finance.test.ts` (22), `packages/domain/src/journal.test.ts` (12),
`src/test/financeRepository.test.tsx`.

**T-16c reporting as built (VERIFIED by tests; needed no owner decision):** `computeStatementTotals` in
`packages/domain/src/statements.ts` (income statement, balance sheet and cash-flow totals on exact decimals, with the demo
chart's classification rules carried over unchanged), `GET /v1/finance/statements?fiscalYear=` and
`GET /v1/finance/accounts/:id/ledger?from=&to=` (opening balance, posted lines of the account and its sub-accounts with a running
balance, closing balance; at most 1,000 lines, flagged `truncated`). Parity: `src/test/statementsParity.test.ts` and
`apps/api/src/finance.test.ts` check the server figures equal the web figures to the baisa. The web screens still compute
their reports from the loaded chart; they can switch to these routes when reports need server-side filtering.

**T-16b, d, e, f, g, h as built (VERIFIED by tests; defaults D-31 to D-39, open to owner change):** migration 0010 (tables
`finance_dimensions`, `finance_settings`, `exchange_rates`, `tax_codes`, `recurring_journals`; period status history columns;
cost-centre, profit-centre and counterparty columns on journal lines) and 0011 (row-level security, column grants, a period guard
so a locked period never reopens, a chart guard for parents, classes and deactivation with a balance, and the line guard extended
to dimensions and counterparties), with rollback scripts. Domain rules in `packages/domain/src/periods.ts`, `fx.ts`, `chart.ts`,
`recurring.ts` and foreign-currency lines in `journal.ts`. Services in `apps/api/src/finance/` (`periods.ts`, `setup.ts`,
`recurring.ts`, `revaluation.ts`; approval gate and submit in `ledger.ts`), routes in `apps/api/src/routes/financeSetup.ts`:
`POST /v1/finance/periods/:id/close|reopen|lock`, `POST /v1/finance/fiscal-years`, `POST /v1/finance/fiscal-years/:year/close`,
`POST /v1/finance/journals/:id/submit`, `GET|POST /v1/finance/exchange-rates`, `GET|POST /v1/finance/tax-codes`,
`POST /v1/finance/accounts`, `PATCH /v1/finance/accounts/:id`, `GET|POST /v1/finance/dimensions`, `PATCH /v1/finance/dimensions/:id`,
`GET|PATCH /v1/finance/settings`, `GET|POST /v1/finance/recurring-journals`, `PATCH /v1/finance/recurring-journals/:id`,
`POST /v1/finance/recurring-journals/run`, `POST /v1/finance/fx-revaluation`, `GET /v1/finance/intercompany`. Tests:
`apps/api/src/financeSetup.test.ts` (20) and `packages/domain/src/financeWave.test.ts` (12). In http mode the Period-End screen
closes, locks and reopens periods and runs the year-end on the server, and the FX screen saves rates on the server; the chart,
dimension, tax-code, recurring and revaluation functions are API only (no new screens yet).
**Not built, on purpose:** separate AP/AR/inventory period locks (D-31), statutory reserve transfer (D-32, advisor), rate feeds
and average rates (D-33), VAT on documents and VAT returns (AP/AR, Phase E), a branch master (D-37), intercompany matching and
elimination (D-38, no consolidation model), a scheduler for recurring journals (B6).

**Defaults applied for T-16a, each changeable by the owner** (register entries D-27 to D-30): Q-1 HOLD-01 holds the demo ledger and
the other three companies get none (D-27); Q-2 opening-balances journal on 2025-12-31, the three demo vouchers unchanged, and
one summary journal on 2026-03-31 for the rest of the period movements, which reproduces the web chart to the baisa (D-28);
Q-6 one continuous JV series, continuing at JV-2026-0045 (D-29); Q-12 the other screens show demo data and cannot post (D-30).
Known difference: the web demo has periods 2026-03 and 2026-04 open, the server seed (T-13) has FY2026 periods 1-6 closed, so
server postings and reversals go to 2026-07 onwards.

Evidence levels follow [governance/00](../governance/00-governance-overview-and-conventions.md). Questions for the owner are
numbered Q-1 to Q-12 here; on approval they become entries in the decisions register
([governance/09](../governance/09-owner-decisions-register.md)).

## 1. Current Finance implementation (VERIFIED)

### 1.1 Front end (`src/modules/finance`, about 6,200 lines)

| Item | State |
| --- | --- |
| Hierarchy | 10 functional areas, 46 level-4 transactions (16.01.01.01 to 16.10.01.05), 9 view components. 15 transactions have their own tab (T-15 pilot, `routeTabs.ts`) |
| Store | `financeStore.tsx`: 18 collections, 16 actions, React state only. Finance does **not** persist to `localStorage` |
| Repository | `financeRepository.ts`: `load()` only, no write methods. `mock` returns the seed; `http` calls `GET {api}/finance/snapshot`, which does not exist on the API (no `/v1` prefix, no route) |
| Posting rules (T-02) | `financeValidation.ts` `prepareJournalEntry`: amounts numeric, non-negative, one-sided; account exists, active, not a header/control (an account with children); at least two lines; balanced in base currency after rounding to currency decimals; base amounts derived from rate (caller value ignored); period exists, is OPEN in GL and, for AP/AR/receipt vouchers, in that sub-ledger; posting date inside the period. Year-end vouchers are exempt from the "period must exist" check |
| Ledger | `financeLedger.ts`: `applyLinesToChart` adds movements to the stored balances of the account and all ancestors; `buildReversalEntry` swaps sides; reversal posts in the earliest open period, once, and a reversal cannot be reversed |
| Statements | `financialStatements.ts` computes TB, P&L, balance sheet and cash flow from the chart's stored balances |
| Money | JavaScript numbers, rounded with `Math.round(x * 10^d)`; VAT computed in views as `subTotal * 0.05` (`AccountsPayableView.tsx:58`, `AccountsReceivableView.tsx:55`) |
| Identity | Hard-coded names (`postedBy: 'Salim Al-Harthy (CFO)'`, `'SYSTEM_AP_ENGINE'`); no audit trail; voucher numbers from `journalEntries.length + 45` |
| Tests | 44 passing in `financeValidation`, `financialStatements`, `financePosting`, `financeRepository`, `financeRouteTabs`; e2e `finance-posting.spec.ts` (post and reverse, header refusal, year-end once) |

**Store actions and what they really do:**

| Action | Posts to GL through the rules | Notes |
| --- | --- | --- |
| `addJournalEntry`, `postJournalEntry`, `reverseJournalEntry` | Yes | Can create a voucher directly as POSTED; DRAFT can be posted without approval; no submit/approve action exists although the status type has SUBMITTED/APPROVED |
| `postSupplierInvoiceToGL` | Yes | Accounts 5010/1050/2010 hard-coded; rate forced to 1 |
| `runDepreciationPosting` | Yes | Sums `monthlyDepreciationRate`; no once-per-period guard |
| `triggerYearEndClosing` | Yes | Closes leaf P&L accounts to 3020; posts to `YYYY-12` even when that period is not defined |
| `approveSupplierInvoice` | No | Sets APPROVED_L2 directly; no approver check |
| `addSupplierInvoice`, `addCustomerInvoice`, `addCustomerReceipt` | No | AR invoices and receipts never reach the ledger |
| `lockFiscalPeriod` | No | Flips flags; any status can be reopened, including HARD_CLOSED |
| `executeCostAllocation` | No | Only sets `lastExecutedDate` |
| `reconcileBankTransaction`, `reconcileIntercompanyTransaction` | No | Flags only |
| `eliminateIntercompanyTransaction` | No | Invents an `ELIM-JV-nnn` id with no journal |
| `updateCurrencyRate` | No | Stores a 4-decimal inverse rate |

**Seed data (fictional):** 36 accounts (8 headers, 1 control account 1010 with 3 bank sub-accounts, 27 posting accounts),
3 posted vouchers (JV-2026-0042 to 0044), 4 periods (2026-01 and 2026-02 HARD_CLOSED, 2026-03 and 2026-04 OPEN),
6 rates (OMR base). The chart **stores** opening, period debit, period credit and closing balances; they are not the sum of
the 3 vouchers. VAT summary, financial ratios and profit-centre results are static figures. The seed belongs to no company.

### 1.2 API and database (`apps/api`, `packages/domain`)

| Exists | Missing for Finance |
| --- | --- |
| `companies` (base currency), `memberships` (roles, approval limit), `currencies` (13, minor units), `fiscal_periods` (one status: OPEN/CLOSED/LOCKED), `number_series` (JV series seeded per company, counter at 1), `audit_log` (append-only triggers), `idempotency_keys`, `attachments`, `approval_requests` (T-14) | Chart of accounts, journal headers, journal lines, balances, exchange rates, tax codes, cost/profit centres, **branches** (no table at all), recurring journals, sub-ledger period statuses, every Finance route |
| `withRls`, RLS on 11 tables (migrations 0003 to 0006 **not applied** to any hosted database), `defineRoute`, idempotency, `writeAudit`, gapless `allocateNumber`, OpenAPI | RLS policies and grants for Finance tables; `fiscal_periods` has no UPDATE policy or grant for `afe_app` |
| Domain: `toScaled`, `compareDecimal`, `isDecimal`, `decideApproval`, `can`, `ROLE_PERMISSIONS` (POST and REVERSE exist), `formatDocumentNumber` | Decimal add, subtract, multiply-and-round; a server version of the posting rules |
| Demo seed: tenant `demo`, 4 companies (HOLD-01 OMR, IND-02 OMR, CON-03 AED, TECH-04 SAR), 7 users, FY2026 periods 1-6 CLOSED and 7-12 OPEN | Finance demo data |

Baseline today: API 132 tests and domain 10 tests pass; Finance web tests 44 pass.

## 2. Gaps against the nine requirements

| # | Requirement | Gap |
| --- | --- | --- |
| 1 | PostgreSQL source of truth | No Finance tables or routes; the web `http` path points at a non-existent endpoint |
| 2 | GL as central posting engine | Rules live only in the browser; several screens change financial state without a journal (AR, receipts, eliminations, allocations) |
| 3 | Posted = immutable | Front-end convention only; nothing in the database prevents UPDATE/DELETE |
| 4 | Decimal strings | Web uses floats; domain has comparison only, no arithmetic |
| 5 | Audit in same transaction | Pattern exists (`writeAudit`); Finance has no audit at all |
| 6 | Tenant, company, branch isolation | Tenant and company: RLS model ready, not applied hosted. **Branch: not modelled** (no table; T-08 branch scoping and T-09 branch isolation open) |
| 7 | Server authorisation and approvals | `requirePermission`, `decideApproval`, `approval_requests` exist; no Finance route uses them; journal approval and maker-checker rules undefined |
| 8 | Preserve Finance and demo tenant | Mock mode must stay unchanged; the demo ledger's stored balances cannot be rebuilt from its 3 vouchers |
| 9 | OMR 3 decimals, configurable currencies and VAT | Currency scale exists; no rate table, no tax-code configuration; VAT 5% hard-coded in two views |

## 3. Recommended sequence

T-16 is split into slices. Each slice is an end-to-end change (migration, domain rules, API, web `http` path, tests, docs)
that leaves `main` green and the public demo (mock mode) unchanged.

| Slice | Contents | Blocked by |
| --- | --- | --- |
| **T-16a** (first slice, section 4) | Ledger core: accounts, journals, lines, immutability, post and reverse, trial balance, base currency only, one demo company | Q-1, Q-2 |
| T-16b | Fiscal periods: sub-ledger statuses, soft/hard close semantics, close and reopen API with audit, year-end close on the server with a rerun guard | Q-3, Q-9 |
| T-16c | Reporting: GL inquiry with running balance, account statement, financial statements on the server (decimal port of `financialStatements.ts`), parity with the client to the baisa | T-16a |
| T-16d | Currencies and VAT configuration: exchange-rate table and API, foreign-currency lines, tax-code master (rates by effective date). VAT calculation on documents stays with AP/AR | Q-5, Q-10 |
| T-16e | Chart of accounts maintenance and dimensions (cost centre, profit centre; branch once modelled) | Q-7, Q-8 |
| T-16f | Journal approval through `approval_requests` and maker-checker on posting | Q-4 |
| T-16g | Recurring journals (manual "run due" endpoint until a worker exists, B6) | Q-4 |
| T-16h | FX revaluation and intercompany (matching, elimination) | Q-5, Q-11 |
| Outside T-16 unless the owner says otherwise | AP 16.02 (Wave 2), AR 16.03 (Wave 3), Cash & Bank 16.04 (Wave 4), Fixed assets 16.05 (Wave 7), VAT returns 16.08.01.05 (Phase E / T-27), accruals/provisions and cost allocation (16.06.01.01-03, 16.07.01.03: not placed in the plan) | Q-12 |

## 4. First vertical slice: T-16a "manual journal: create, post, reverse, trial balance"

**Scope.** One demo company (proposed HOLD-01, OMR). Base-currency lines only: a line in another currency is refused with a
clear reason until T-16d, so no exchange-rate or rounding policy is needed yet. Amounts with more decimals than the currency
allows are refused, not rounded. Periods use the existing `fiscal_periods.status`: only OPEN accepts postings.

**Database (proposed, section 6):** `gl_accounts`, `journal_entries`, `journal_lines`; triggers that make posted entries and
their lines immutable and that refuse a POSTED entry whose base debits and credits differ or whose posting date is not in an
OPEN period of its company; one reversal per entry (unique `reversal_of`); RLS and least-privilege grants.

**Domain (`packages/domain`):** decimal `add`, `sub`, `sum`, `negate` on scaled BigInt; `validateJournal` (decimal-string port
of `prepareJournalEntry`, same messages); `buildReversal`.

**API routes (all `requirePermission`, all writes audited and idempotent):**

| Route | Permission |
| --- | --- |
| `GET /v1/finance/accounts` | VIEW |
| `GET /v1/finance/periods` | VIEW |
| `GET /v1/finance/journals` (cursor, filters) and `GET /v1/finance/journals/:id` | VIEW |
| `POST /v1/finance/journals` (draft) | CREATE |
| `POST /v1/finance/journals/:id/post` | POST |
| `POST /v1/finance/journals/:id/reverse` | REVERSE |
| `GET /v1/finance/trial-balance?period=` | VIEW |

Server rules: totals, base amounts, account names, numbers, `created_by`/`posted_by` and timestamps come from the server,
never the request. Post is a guarded `UPDATE ... WHERE status IN (postable) RETURNING`, so two concurrent posts cannot both win.
Balances are computed on read from posted lines (roll-up through the account tree); a stored-balance table is deferred to
the performance work in Phase F.

**Web (http mode only; mock mode untouched):** repository gains `listAccounts`, `listJournals`, `createJournal`,
`postJournal`, `reverseJournal`, `trialBalance`; the store's GL actions return `Promise<PostingResult>` in both modes (four
call sites: GL, AP, Fixed assets, Period-end views), with server refusals shown through `describeRefusal`. Collections not yet
on the server follow Q-12.

**Demo seed:** the 36 accounts for HOLD-01 and the demo ledger represented as decided in Q-2; JV counter continued so the
next number is JV-2026-0045 (Q-6).

## 5. Dependencies, risks and acceptance criteria

**Dependencies:** T-02 (done), T-08 company context (done for Finance), T-09 RLS (merged; 0003 to 0006 not applied hosted),
T-13a repository pattern, T-14 approvals (for T-16f), T-07 sign-in (dormant; local and CI use the dev token), D-02 hosting
(approved, not created: needed only to deploy, which T-16 does not do).

**Risks:**

| Risk | Mitigation |
| --- | --- |
| Demo balances cannot be rebuilt from vouchers, so server statements differ from today's screens | Owner decides representation (Q-2); parity test against the client reference |
| Two rule sets (web floats, server decimals) drift | Shared fixture table run against both; in http mode the server decides |
| Sync-to-async store change breaks mock behaviour | Mock path keeps the same results; existing 44 tests and e2e must pass unchanged |
| pglite and PostgreSQL 16 differ on triggers / deferred checks | CI already runs both; DB-level tests for every trigger |
| Precision and rounding decided late force re-posting | Slice avoids rounding (base currency, exact decimals); Q-5 before T-16d |
| Branch isolation required but unmodelled | Q-8 before any branch column is added |
| Scope creep across 46 transactions | Slices as in section 3; Q-12 fixes the boundary |
| Balances on read are slow at scale | Indexes on (company, account, posting date); materialise in Phase F after load tests |

**Acceptance criteria for T-16a:**

1. Migrations generate and apply on a fresh embedded database and PostgreSQL 16 in CI; rollback scripts revert them; nothing applied to a hosted database.
2. The server refuses: unbalanced (to the baisa), fewer than two lines, negative or two-sided lines, inactive / header / other-company accounts, posting dates outside an OPEN period of the company, non-base currencies, too many decimals. Caller-supplied totals and base amounts are ignored.
3. A posted entry and its lines cannot be updated or deleted through the API, as `afe_app`, or by direct SQL as the owner role (trigger).
4. Reversal: equal and opposite, in the earliest open period, linked, once; a reversal cannot be reversed.
5. Every create, post and reverse writes one audit row with before/after in the same transaction; a refused or failed request leaves no entry, no audit row and no consumed number.
6. JV numbers are gapless per company.
7. Users of another company or tenant cannot read or change Finance rows (RLS and API tests).
8. Permission matrix enforced from database roles (accountant cannot post; auditor and viewer cannot create; REVERSE only where the catalogue grants it).
9. Idempotent retries never double-post.
10. The server trial balance balances, and for the demo company equals the client reference to the baisa (per Q-2).
11. In http mode the GL screen lists, posts and reverses through the API; mock mode behaves exactly as today.
12. Gate: `npm run lint`, `npm test`, `npm run build`, `npm run e2e`, `npm run lint:api`, `npm run test:api` pass; `bun audit` stays at 0; governance 04 and the plan updated.

## 6. Proposed migrations (not created)

| File | Kind | Contents |
| --- | --- | --- |
| `0007_finance_ledger_core` | generated (`drizzle-kit generate`) | enums (account class, journal status, journal type); `gl_accounts` (company, code unique per company, names EN/AR, class, sub-class, parent, reconcilable, active); `journal_entries` (company, number, type, voucher and posting dates, period, status, base currency, totals, narration, reference, created/posted by and at, `reversal_of` unique); `journal_lines` (entry, line no, account, debit, credit, currency, rate, base debit, base credit, description; checks: non-negative, one-sided); indexes |
| `0008_finance_ledger_guards` | custom | immutability triggers on posted entries and their lines; deferred constraint trigger: POSTED entry balanced and dated in an OPEN period of its company; lines must reference accounts of the entry's company |
| `0009_finance_rls` | custom | RLS on the three tables; `afe_app` SELECT and INSERT, column-limited UPDATE on draft headers only; no DELETE; revoke `anon`/`authenticated` |
| later | per slice | sub-ledger period statuses (T-16b), exchange rates and tax codes (T-16d), cost/profit centres (T-16e), recurring journals (T-16g) |

Each migration ships with a rollback script in `apps/api/rollback/`, and updates `RLS_TABLES`, `rls.test.ts` and
`EXPECTED_TABLES` in `ops/verifyRestore.ts`. Demo data goes in `db/seed.ts`, not in migrations.

## 7. Test strategy

| Layer | Tests |
| --- | --- |
| Domain | Decimal arithmetic (including values above 2^53 and per-currency scale); `validateJournal` against a shared fixture table that also runs against the web `prepareJournalEntry` (P1 to P6 and the other T-02 cases) |
| Database | Every trigger refuses UPDATE/DELETE of posted rows even as owner; unbalanced or closed-period POSTED refused at database level; one reversal per entry; number rollback leaves no gap; audit rolled back with the change |
| RLS | Cross-company and cross-tenant reads and writes return nothing; `afe_app` cannot delete; Data API roles have no access |
| API | Draft, post, reverse flows; permission matrix; 422 with reasons; idempotent replay; two concurrent posts, one wins; trial balance after each step; parity with the client reference for the demo company |
| Web | Repository http tests with mocked `fetch` (as `systemManagementRepository.test.tsx`); store in http mode: loading, error, company switch clears data, refusals shown; all existing mock-mode tests and e2e unchanged |

## 8. Questions for the owner

| Id | Question | Blocks |
| --- | --- | --- |
| Q-1 | Which demo company owns the Finance demo ledger (recommendation: HOLD-01, OMR)? Do the other three companies get an empty chart, a copy, or nothing? | T-16a |
| Q-2 | How are the demo balances represented on the server: one opening-balance journal plus one movements journal, an opening-balance import, or something else? (The stored balances cannot be derived from the 3 demo vouchers.) Format of real opening-balance imports can wait. | T-16a |
| Q-3 | Fiscal periods: meaning of soft versus hard close (who may post in a soft-closed period; can a hard-closed period be reopened, by whom?); are GL, AP, AR and inventory locked separately; mapping to the database statuses; which demo periods are open (web: Mar-Apr 2026; database seed: Jul-Dec 2026); calendar year assumed Jan-Dec, adjustment period needed? | T-16b |
| Q-4 | Journals: must a journal be approved before posting, and above what amount? May the person who created a journal post it? Who may reverse (catalogue: only CFO and admin have REVERSE)? | T-16f, T-16g |
| Q-5 | Rounding mode (half-up or half-even), exchange-rate precision and direction, rate source and who maintains it, rate types (spot, average, closing) | T-16d, T-16h |
| Q-6 | Numbering: one JV series for all voucher types or one per type; reset each fiscal year or continuous; continue the demo at JV-2026-0045? | T-16a (default: one JV series, continuous, continue at 0045) |
| Q-7 | Chart of accounts rules: may an account with a balance be deactivated; may a posting account later get sub-accounts; does an account's currency restrict its lines; code structure | T-16e |
| Q-8 | Branch: an access boundary (rows hidden from users of other branches) or only a reporting dimension? Requirement 6 names branch isolation; no branch model exists yet | T-16e, any branch column |
| Q-9 | Year-end close: closing entries to retained earnings or another method; must all periods be closed first; any statutory reserve transfer (to be confirmed with an advisor, not assumed) | T-16b |
| Q-10 | VAT configuration: tax-code list and treatment (standard 5%, zero-rated, exempt, out of scope, reverse charge on imports), account mapping, effective dates; to confirm with a tax advisor | T-16d |
| Q-11 | Intercompany and FX revaluation: counterparty mapping, matching tolerance, elimination level, which accounts are revalued, gain/loss accounts, auto-reversal | T-16h |
| Q-12 | T-16 boundary: confirm that AP, AR, Cash & Bank, Fixed assets and VAT returns stay in their later waves; and in http mode, should those screens show the local demo data read-only with a notice (recommended; actions that post are blocked) or be hidden? | T-16a web part |
