# T-15 plan: each process (L3) and transaction (L4) URL selects its own screen

Status: **audit and ratchet built; the refactor itself is NOT started** and needs the owner's choice of approach (section 3). Evidence: VERIFIED (measured by `src/test/urlScreens.test.tsx`), PROPOSED, DECISION NEEDED.

## 1. Measurement (VERIFIED)
Method: render each module runner with the route props of an area, then of each of its processes, then of each transaction, and compare the rendered text with the parent's. "Same" means the URL shows the same screen as its parent (no screen of its own). 124 areas, 129 processes, 525 transactions.

| Module | Processes | Same as area | Transactions | Same as process |
|---|---|---|---|---|
| system-management | 15 | 0 | 70 | 70 |
| business-intelligence | 7 | 7 | 29 | 8 |
| administration | 8 | 8 | 32 | 16 |
| banking-treasury | 7 | 7 | 29 | 29 |
| procurement | 9 | 9 | 30 | 30 |
| sales-crm | 8 | 8 | 32 | 25 |
| inventory | 7 | 7 | 28 | 28 |
| manufacturing | 6 | 0 | 24 | 24 |
| hr | 7 | 0 | 29 | 0 |
| projects | 6 | 6 | 25 | 25 |
| budgeting | 5 | 5 | 19 | 19 |
| scm | 6 | 6 | 21 | 21 |
| assets | 6 | 6 | 25 | 25 |
| quality | 6 | 6 | 22 | 22 |
| construction | 8 | 8 | 32 | 32 |
| financial-accounting | 10 | 10 | 46 | 46 |
| compliance-risk-audit | 8 | 0 | 32 | 0 |
| **Total** | **129** | **93** | **525** | **420** |

So 36 of 129 process URLs and 105 of 525 transaction URLs show a screen of their own today; the rest show the parent's screen. HR and Compliance already do it at both levels and Manufacturing and System Management at process level: they are the reference implementations.

## 2. Cause (VERIFIED)
Runners choose a screen by functional area (for example Finance sections 16.01 to 16.10). Below that, each area view keeps its own internal tabs in component state, so the process and transaction props are read for highlighting only and the URL does not drive the tab. The browser URL therefore changes (T-12 router) but the screen does not.

## 3. Options (DECISION NEEDED)
| Option | What | Cost and risk |
|---|---|---|
| A. Route-driven tabs (recommended) | Per module, a small map from process id and transaction id to the existing internal tab or sub-view; the view reads it from the route props, and a click on a tab navigates (so the URL follows). Done module by module, Finance first, with the ratchet lowering its numbers each time. | Needs a reviewed mapping of 129 processes and 525 transactions to existing screens. Many transactions have no dedicated screen: they would map to the closest existing tab, which is a product decision (D-01). Touches every module view, in small steps. |
| B. Honest placeholders | Where no screen exists, show the generic transaction view that already exists (title, description, "not built yet") instead of silently showing the parent. | Cheap and truthful; does not add features. Changes what users see on deep links. |
| C. Keep as is | Accept parent fallback; keep the ratchet so it cannot get worse. | No effort; the 525 transaction URLs stay indistinguishable. |

Recommended: A for Finance, Procurement and Sales first (the modules that go onto the database first, T-16 onward), B for transactions with no screen, ratchet enforced throughout.

## 4. What T-15 built
- `src/test/urlScreens.test.tsx` measures every module (about 7 seconds) and fails if any module has more URLs falling back to the parent than the baseline in `src/test/urlScreenBaseline.json`, or if a module improved and the baseline has not been lowered (so progress is locked in).
- This plan. No module code changed; the demo and e2e behaviour are unchanged.

## 5. Needed from the owner
Choose A, B or C; if A, the order of modules; and who reviews each mapping (process or transaction to screen).

## 6. Pilot: Finance (built, option A, awaiting mapping review)
Finance transaction URLs now select the tab that is that transaction (`src/modules/finance/routeTabs.ts`; views take a `routeTab` prop and still let the user switch tabs). Only transactions whose name is clearly one existing tab are mapped (22); the rest, for example Credit Notes, Receipt Allocation, Cash Transactions, Provisions, Cost Analysis, Input and Output VAT, show the area default exactly as before. Result: Finance transaction URLs with their own screen went from 0 to 15 of 46 (the other mapped ones already are the area's default tab). Clicking a tab does not yet change the URL (follow-up).

Mapping to review (transaction id to tab or report):

| Transaction | Screen |
|---|---|
| `tx-coa` | `coa` |
| `tx-journal-entries` | `journals` |
| `tx-recurring-journals` | `recurring` |
| `tx-general-ledger-tx` | `gl-inquiry` |
| `tx-cust-invoices-ar` | `invoices` |
| `tx-cust-receipts-ar` | `receipts` |
| `tx-cust-aging-ar` | `aging` |
| `tx-cash-bank-balances` | `balances` |
| `tx-bank-trans` | `transactions` |
| `tx-bank-recon-acct` | `reconciliation` |
| `tx-period-closing` | `closing-matrix` |
| `tx-accruals` | `accruals-prepayments` |
| `tx-prepayments` | `accruals-prepayments` |
| `tx-year-end-closing` | `year-end` |
| `tx-cost-centers` | `cost-centers` |
| `tx-profit-centers` | `profit-centers` |
| `tx-cost-allocation` | `allocation-cycles` |
| `tx-tax-reporting` | `vat-return` |
| `tx-trial-balance` | `trial-balance` |
| `tx-profit-loss-stmt` | `income-statement` |
| `tx-balance-sheet-stmt` | `balance-sheet` |
| `tx-cashflow-stmt` | `cash-flow` |

For the other modules the same pattern applies once the owner approves each mapping.
