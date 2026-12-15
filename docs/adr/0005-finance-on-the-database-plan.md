# T-16 plan: Wave 1 Finance on the database

Status: **T-16a built (server-side posting rules, pure code); T-16b onward is PLAN waiting on owner decisions.** Evidence: VERIFIED (code and tests), PROPOSED, DECISION NEEDED.

## 1. What T-16a built (VERIFIED)
`packages/domain/src/journal.ts` (`prepareJournal`) is the web app's journal posting rules (T-02) on exact decimal strings, so the API can enforce them whoever calls it: at least two lines, one side per line, no negative amounts, accounts exist and are active and not header/control accounts, amounts within the currency's decimals, base amounts derived from the rate (never taken from the caller), debits equal credits in the base currency, the posting date inside an open fiscal period (general ledger, and the AP or AR sub-ledger for those vouchers), year-end vouchers allowed into an unloaded year. New exact helpers in `decimal.ts`: `fromScaled`, `sumDecimals`, `multiplyDecimal` (half away from zero, no floating point).
- Two deliberate differences from the web version: an amount with more decimals than its currency allows is **refused** instead of silently rounded, and every amount and rate is a decimal string.
- Tests: 15 in `packages/domain/src/journal.test.ts` (balanced, one-baisa imbalance, floating-point traps, amounts above 2^53, negatives, two-sided lines, bad accounts, blanks, currencies and rates, every period case, drafts) and 14 in `src/test/journalParity.test.ts`, which runs the web rules and the server rules on the same vouchers with the real seed chart and calendar and requires the same verdict, the same totals and the same first reason.

## 2. Gap between the screens and the database (VERIFIED)
| Item | Web Finance (mock) | Database today |
|---|---|---|
| Chart of accounts | 5 classes, sub-classes, levels, parent codes, currency, reconcilable flag, opening balance and running movements | no table |
| Journals | voucher with lines, types, status flow (draft, submitted, approved, posted, reversed), reversal links, cost and profit centre, project | no table (`number_series` has the voucher numbering) |
| Fiscal periods | per period GL, AP, AR and inventory status, each OPEN, SOFT_CLOSED or HARD_CLOSED | `fiscal_periods` has one status: OPEN, CLOSED or LOCKED |
| Rates | rate table per currency | `currencies` has decimals only; no rate table |
| Approval of vouchers | status inside the voucher | `approval_requests` (T-14) exists separately; link not defined |
| Statements | computed in the browser from the seed ledger | none; must be computed on the server from posted lines |

## 3. Proposed slices
| Slice | Content | Needs from the owner |
|---|---|---|
| T-16b Schema | `accounts`, `journal_entries`, `journal_lines` (amounts `numeric(18,3)`, base amounts stored, never updated after posting, append-only like the audit log), exchange rates table, period model; all with RLS and tests (the T-09 rules) | **Chart of accounts structure and numbering**, **period model** (keep three statuses per sub-ledger or one), where rates come from and who maintains them |
| T-16c Post endpoint | `POST /v1/journals` (draft), `/:id/post` using `prepareJournal`, `allocateNumber` and the audit log in one transaction; `POST /:id/reverse` building the reversing voucher | Voucher status flow and who may post (links to T-14: does posting need an approved request, above which amount) |
| T-16d Read side | account balances, trial balance, ledger inquiry computed from posted lines on the server | Statement presentation rules (IFRS layout), rounding of statements |
| T-16e Web repository | Finance store reads and posts through the API in http mode, as Module 01 did in T-13 | D-02 (API host) provisioning |
| T-16f Data load | Opening balances import | Opening balance source and cut-over date |

## 4. Decisions needed (new: D-27 to D-29)
D-27 chart of accounts structure and numbering (use the demo chart as a template or the customer's own); D-28 the fiscal period model and the rate source; D-29 the voucher status flow and when posting needs an approval. Existing: D-01, D-02 (approved: second Vercel project), D-26 (approval currency).

## 5. Rules for every slice
Money is a decimal string end to end; posted lines are never edited or deleted (reverse them); numbering inside the posting transaction; a posting writes an audit row in the same transaction; every new table gets RLS, grants and tests; mock mode of the web app stays the default and unchanged.
