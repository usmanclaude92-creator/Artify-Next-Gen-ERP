# ADR 0008: T-19 Wave 4, Banking & Treasury on the database (assessment and plan)

Status: **T-19a APPROVED by the owner (2026-12-16, "Approve T-19a plan") and BUILT** with the recommended defaults recorded as
D-129 to D-138 (section 18). **T-19b APPROVED (2026-12-16, "Go ahead") and BUILT** with D-139 to D-147 (sections 19 and 20).
**T-19c APPROVED (2026-12-16, "Approve T-19c plan") and BUILT** with D-148 to D-157 (sections 21 and 22). **T-19d
APPROVED (2026-12-16, "Approve T-19d plan") and BUILT** with D-158 to D-167 (sections 23 and 24). **T-19e APPROVED (2026-12-16, "Yes" to the plan) and BUILT** with D-168 to D-177 (sections 25 and 26). **T-19f APPROVED (2026-12-17, "Yes" to the plan, including the D-182 exception) and BUILT** with D-178 to D-187 (sections 27 and 28). **T-19g APPROVED (2026-12-17, "Yes" to the plan as records only) and BUILT** with D-188 to D-197 (sections 29 and 30). **T-19h APPROVED (2026-12-17, "Approve T-19h plan") and BUILT** with D-198 to D-207 (sections 31 and 32), computed only, no migration. **T-19i APPROVED (2026-12-17, "Yes" to the plan as written) and BUILT** with D-208 to D-217 (sections 33 and 34), migrations 0050-0051. **T-19j APPROVED (2026-12-17, "go ahead") and BUILT** with D-218 to D-221 (section 35), web only. No hosted database, production setting or deployment was touched; migrations 0036-0051 are not applied to any hosted database. Every proposal below is marked PROPOSED; every question the owner must answer is in section 12
(BT-1 to BT-20) and marked DECISION NEEDED. Where a recommendation leaves a value open, the plan does not invent one. The
assessment is as inspected on 2026-12-16, `main` at `a6ac69b` (Wave 3 merged, PRs #26 to #33).

Scope: module 04 Banking & Treasury (04.01 to 04.07), the settlement side of AP (16.02) and AR (16.03), and the posting of bank and
cash movements into the T-16 ledger. Payroll payments (Wave 8), project schedules in the forecast (Wave 6) and any live connection
to a bank are out of scope. All names, amounts, banks and accounts in examples are fictional demo values, not policies.

## 1. The treasury lifecycle

| # | Step | Web screen (04) | Server today | Proposed slice |
| --- | --- | --- | --- | --- |
| 1 | Bank master, bank accounts, signatories, limits | 04.01.01.01-04 | none (bank and cash are plain GL accounts 1011, 1012, 1015) | T-19a |
| 2 | Supplier payment from open AP items (single) | 04.03.01.01, 04.03.01.04 | read-only payment proposal (T-17g, D-85 to D-88) | T-19a |
| 3 | Payment run (batch) from the proposal, cheques, payment files | 04.03.01.02-03 | none | T-19c |
| 4 | Customer receipts and allocation | 04.04.01.01, 04.04.01.04 | built in T-18c on bank GL accounts | T-19a links them to bank accounts |
| 5 | Other receipts, deposits | 04.04.01.02-03 | none | T-19d |
| 6 | Bank statement import (CSV, MT940) | 04.05.01.01 | none | T-19b |
| 7 | Automatic and manual matching, adjustments, reconciliation report | 04.05.01.02-04 | none | T-19b |
| 8 | Cash accounts, cash receipts and payments, cash position | 04.02 | none | T-19d |
| 9 | Petty cash imprest: advances, expenses, replenishment, count | 04.06 | none | T-19e |
| 10 | Bank transfers between own accounts, bank charges | 04.07.01.04 | none | T-19d |
| 11 | Post-dated cheques received and issued | 04.07.01.05 | none | T-19f |
| 12 | Facilities, guarantees, letters of credit | 04.07.01.03 | none | T-19g |
| 13 | 13-week cash-flow forecast and treasury position | 04.07.01.01-02 | AP and AR aging exist (T-17g, T-18c) | T-19h |
| 14 | Realised FX on foreign payments and receipts | none | refused today (D-82, D-127) | T-19i |

## 2. What exists and the gaps

### 2.1 Web (VERIFIED)

- `src/modules/banking-treasury/` has 7 views (about 11,600 lines) and one store, `bankingTreasuryStore.tsx` (1,612 lines), with 36
  actions: bank masters, accounts, signatories, limits; cash accounts and movements; bank payments, cheques, electronic batches and
  a payment approval queue; customer and other receipts, allocation, deposit slips; statement import, an auto-matching "engine",
  manual reconciliation and adjustments; petty cash accounts, advances, expenses and reconciliations; facilities, bank charge
  audits and post-dated cheques.
- The store keeps its **own** list of GL journal entries (`glJournalEntries`); nothing reaches the Finance ledger. Receipts are
  "allocated" to invoice numbers that exist only in its mock data, not to AR open items.
- Payment approval tiers are decided **in the browser** by `bankingWorkflowEngine.ts`, with OMR thresholds from 500 to 500,000 in
  code. Under the security rules a permission decided in the browser grants nothing; these values are demo values, not policy.
- Statement matching is simulated (a fixed "AI suggested 88%" score); it must be labelled as simulated or replaced.
- State persists to `localStorage` (`artify_bnk_*`); the module has no repository and no `http` mode.

### 2.2 Server (VERIFIED)

- Bank and cash are GL accounts: 1010 "Cash & Bank Balances" (header) with 1011 and 1012 (bank, OMR) and 1015 (petty cash imprest).
  No bank account entity, no account number, no statement and no reconciliation exist.
- `journal_type` already has `PAYMENT` and `RECEIPT`. Customer receipts (T-18c) post Dr bank GL account, Cr AR 1020, and require an
  active, reconcilable, non-control asset account in the base currency (D-101).
- AP open items (`ap_open_items`) have an amount and a status but **no settled amount**: nothing pays them. The payment proposal
  (`GET /v1/payables/payment-proposal`) is computed and read only (D-85 to D-88).
- Foreign-currency settlement is refused on both sides (D-82 for AP notes and returns, D-127 for AR receipts and credit notes);
  realised exchange differences have no rule yet.
- Approvals are one level only (T-14, `decideApproval`); chains, delegation and dual signatures are open platform items (B6).
- There is no background worker or scheduler (B6), so maturity alerts can only be computed on request.

### 2.3 Gaps against the Wave 4 acceptance criteria (DEVELOPMENT_PLAN)

| Criterion | Gap |
| --- | --- |
| A bank statement imports and auto-matches | No statement tables, no parser, no matching rules |
| Unmatched items are listed | No reconciliation state |
| Reconciled balances match the ledger | No link between a bank account and its GL account, no book-to-bank report |
| (implied) payments, receipts, petty cash and PDCs post to the ledger | Only customer receipts post today |

## 3. Proposed data model (PROPOSED)

All tables carry `tenant_id` and `company_id`, are added to the RLS migration, `RLS_TABLES`, the grants, `rls.test.ts`,
`EXPECTED_TABLES` and the rollback test, as every table since T-09.

| Table | Purpose | Slice |
| --- | --- | --- |
| `banks` | Bank master: name, SWIFT/BIC, branch, country | T-19a |
| `bank_accounts` | One per real account: bank, masked number and IBAN (BT-4), currency, **exactly one GL account** (unique), status, opening date | T-19a |
| `bank_account_signatories` | Who may approve or release payments from the account, with a limit and validity dates (BT-6) | T-19a |
| `supplier_payments`, `supplier_payment_lines` | A payment from one bank account to one supplier, allocated to AP open items | T-19a |
| `payment_allocations` | Settlement of AP open items (mirror of `receipt_allocations`), adds `ap_open_items.settled_amount` | T-19a |
| `payment_runs` | A batch built from the proposal; its payments; the exported file reference | T-19c |
| `bank_statements`, `bank_statement_lines` | Imported statements: account, period, opening and closing balance, lines with value date, amount, reference, counterparty; insert-only | T-19b |
| `bank_matches` | A statement line matched to one or more ledger lines of the bank's GL account (or the reverse), with method (rule, manual) and who matched | T-19b |
| `bank_reconciliations` | A signed-off reconciliation per account and statement date: book balance, bank balance, outstanding items, difference (must be zero) | T-19b |
| `cash_transfers`, `bank_charges`, `other_receipts` | Movements between own accounts, charges and income from the statement, receipts not from customers | T-19d |
| `petty_cash_funds`, `petty_cash_vouchers`, `petty_cash_replenishments` | Imprest float per custodian, expense vouchers, replenishment back to the float | T-19e |
| `post_dated_cheques` | Cheques received (customer) and issued (supplier) with maturity, status (held, deposited, cleared, bounced, cancelled) | T-19f |
| `bank_facilities`, `bank_guarantees`, `letters_of_credit` | Limits, utilisation, expiry, margins and commissions | T-19g |

## 4. Posting rules (PROPOSED rules; accounts DECISION NEEDED)

Every posting goes through the posting layer (lock the document, return if its `posting_events` row exists, else
`postSystemJournal` and record the event in the same transaction), as P2P and O2C do.

| Event | Debit | Credit | Rule |
| --- | --- | --- | --- |
| Supplier payment posted | AP control (2010, or the AP account of the currency) for the allocated amounts | bank GL account of the bank account | `TR-PAY-1` |
| Customer receipt posted (exists) | bank GL account | AR control | `O2C-RCPT-1` |
| Transfer between own accounts | destination bank GL account | source bank GL account (or a transit account, BT-9) | `TR-XFER-1` |
| Bank charge from the statement | bank charges expense (BT-8), input VAT where the bank charges VAT (BT-15) | bank GL account | `TR-CHG-1` |
| Other receipt (interest, refund) | bank GL account | income or the account named on the receipt | `TR-ORC-1` |
| Petty cash voucher | expense lines, input VAT | petty cash GL account (1015) | `TR-PC-1` |
| Petty cash replenishment | petty cash GL account | bank GL account | `TR-PC-2` |
| PDC received (BT-11) | nothing at receipt if held off-ledger; on deposit as a customer receipt | | `TR-PDC-1` |
| Realised FX on settlement (T-19i, BT-13) | FX loss | FX gain (finance FX gain/loss account, 6050 in the demo) | `TR-FX-1` |

- The bank GL accounts become a new `control_kind` `BANK` (PROPOSED, BT-7): only bank sub-ledger vouchers (payments, receipts,
  transfers, charges, petty cash replenishment) and their reversals post to them, so the book side of every reconciliation comes
  from documents. The demo's opening balances stay as "balance before the sub-ledger", as for AP and AR.
- Payment and receipt numbers are allocated at posting (gap-free), as invoices (new series PAY, XFER, PCV, PDC; BT-17).

## 5. Payments: approval, release and segregation of duties (PROPOSED; limits DECISION NEEDED)

- A payment is created by an AP clerk from open items (or the proposal), **approved** by a `payment.approve` holder other than its
  creator within their approval limit (`decideApproval`, base currency), and **released** (posted) by a signatory of the bank
  account who is neither creator nor approver (BT-5, BT-6). The database refuses a posted payment without an approved request and
  a release by the creator.
- The browser tiers of `bankingWorkflowEngine.ts` (500 to 500,000 OMR, dual sign-off above 2,500) are **not** adopted: they are demo
  values decided in the browser. Thresholds and the number of signatures are the owner's (BT-5); until chains exist (B6) the slice
  has one approval plus a release by a different signatory.
- A payment cannot exceed what is open on the items it settles; items on hold (D-88) are refused; a supplier credit (negative items)
  is netted only on the same supplier and currency.
- A posted payment is never edited; it is reversed (its allocations released, items reopened, equal and opposite journal), as
  receipts (D-105).
- Supplier bank details: a change is a sensitive event (fraud risk). PROPOSED: changes audited with before and after masked, and a
  payment to details changed in the last N days needs a second approval (BT-4, BT-18).

## 6. Bank statements and reconciliation (PROPOSED; formats DECISION NEEDED)

- **Import:** CSV with a column mapping saved per bank account first; MT940 (and later camt.053) as a parser in
  `@artify/domain`, pure and tested (BT-10). The file is parsed on the server, never executed; size and line limits; a statement
  whose opening balance does not equal the previous closing balance is refused (or flagged, BT-10). Duplicate imports are refused by
  account, statement date and a hash of the lines.
- **Matching rules** (pure functions in the domain, deterministic, no "AI"): 1) same amount and the payment or receipt number in the
  reference; 2) same amount and value date within N days (BT-12) with a single candidate; 3) one-to-many and many-to-one by sum only
  when proposed to a person, never automatically. Each match records its rule. Unmatched lines are listed on both sides.
- **From the statement:** charges and interest not in the books are created as documents (T-19d) from the line, by a person.
- **Reconciliation:** per bank account and statement date: book balance of the GL account, plus payments not yet on the statement,
  less receipts not yet on the statement, equals the statement closing balance. Signed off by someone other than the preparer
  (BT-14); a signed-off reconciliation is final; matched ledger lines cannot be reversed without unmatching first.
- The web's simulated matching score is replaced by the rule name; where the demo keeps a simulation it is labelled
  "Demo · simulated".

## 7. Petty cash (PROPOSED; limits DECISION NEEDED)

Imprest per custodian (one GL account per float or one shared, BT-16): vouchers with receipts posted by someone other than the
custodian, replenishment of the spent amount from a bank account, and a count that must equal float minus unreplenished vouchers;
a difference is posted only by a finance manager to an account the owner names. Voucher limit per item and per float are the
owner's (BT-16).

## 8. Cheques, facilities, guarantees and letters of credit (PROPOSED)

- **PDC register:** received and issued, maturity date, status changes with dates; a received PDC is deposited as a customer
  receipt on or after maturity; a bounced cheque reverses that receipt and may put the customer on credit hold (BT-11). Alerts are
  computed on request (no scheduler, B6).
- **Facilities, guarantees, LCs:** limits, utilisation and expiry kept as records; commissions and margins posted through
  documents only when the owner defines their accounting (BT-19). Not needed for the MVP criterion; proposed last.

## 9. Cash-flow forecast (PROPOSED)

13 weeks from the reconciled bank balances, AP open items by due date (and the payment proposal), AR open items by due date, PDCs by
maturity and approved but unposted payments; computed on request, never stored; payroll and project schedules added in Waves 6 and
8. Assumptions (collection delay, opening balance date) are the owner's (BT-20).

## 10. Foreign currency (DECISION NEEDED, BT-13)

The T-17f and T-18h pattern (document rate, base amounts, one control account per currency, system revaluation) extends to bank
accounts kept in a foreign currency. PROPOSED for T-19i: a payment or receipt is converted at the rate of its posting date; the
difference to the base amount booked on the open item goes to the FX gain/loss account; this lifts D-82 and D-127 once the owner
approves the rule. Until then payments and receipts stay in the base currency, as today.

## 11. Isolation, permissions, SoD, audit and security

- **Isolation:** RLS on every new table; a bank account and its GL account in the same company (database).
- **Permissions** (new `TREASURY_ROLE_ACTIONS`, as P2P and O2C; PROPOSED): `bank.manage` (finance manager), `payment.enter` (AP
  clerk), `payment.approve` (finance manager, CFO), `payment.release` (signatories only), `statement.import` and `bank.reconcile`
  (treasury or finance), `reconciliation.signoff` (finance manager), `pettycash.custodian`, `pettycash.post`. Roles map to the
  existing demo users; a treasury role may be added (BT-3).
- **SoD:** creator, approver and releaser of a payment are three people; preparer and signer of a reconciliation are two; the
  custodian never posts their own vouchers.
- **Audit:** every change writes `audit_log` in the same transaction. Account numbers and IBANs are written masked (last 4) in audit
  rows and DTOs, as CRM contact details (D-122).
- **No live bank connection** in Wave 4: payment files are generated for download only (BT-10); nothing is sent to a bank. Any
  future connection needs its own security review, secrets outside the browser, and the CSP origins.

## 12. Owner decision checklist (DECISION NEEDED)

| Id | Question | Blocks | Recommendation (PROPOSED) |
| --- | --- | --- | --- |
| BT-1 | Scope of the MVP: which of sections 1 rows 1 to 14 must exist before a pilot | sequence | T-19a (payments), T-19b (statements and reconciliation), T-19d (transfers, charges) for the MVP; the rest after |
| BT-2 | Bank accounts per company only, or shared; one GL account per bank account | T-19a | Per company; exactly one GL account each |
| BT-3 | Roles: is there a treasury role, and which demo users hold which treasury actions | T-19a | Section 11 list; add `treasury_officer` only if the owner wants one |
| BT-4 | Bank details: which fields (account number, IBAN, SWIFT), masking, who may change supplier bank details and what check applies | T-19a | Mask to last 4 everywhere but the edit form; changes audited; a cooling-off rule (BT-18) |
| BT-5 | Payment approval thresholds, number of signatures, and whether approval is in base currency | T-19a | One approval within limit plus release by a different signatory; thresholds set by the owner |
| BT-6 | Signatories per bank account: individual limits, joint signing (A and B), validity | T-19a | Record signatories with a limit; joint signing after approval chains (B6) |
| BT-7 | Lock bank GL accounts as a `BANK` control account (sub-ledger only) | T-19a | Yes; opening balances reported apart |
| BT-8 | Accounts: bank charges expense, interest income, transit account for transfers, petty cash difference | T-19d, T-19e | Owner names them; nothing invented |
| BT-9 | Transfers between own accounts: one step or via a transit account when value dates differ | T-19d | One step on the same day; transit account when the owner names one |
| BT-10 | Statement formats and banks: CSV mapping, MT940, camt.053; payment file formats (WPS, bank-specific CSV, ISO 20022 pain.001) | T-19b, T-19c | CSV and MT940 first; payment files for download only |
| BT-11 | PDCs: on the ledger at receipt (PDC receivable) or off-ledger until deposit; bounced cheque handling and charges | T-19f | Off-ledger until deposit; a bounce reverses the receipt and flags the customer |
| BT-12 | Matching tolerance: value-date window, partial matches, who confirms one-to-many matches | T-19b | Exact amount, ±3 days, single candidate automatic; everything else by a person |
| BT-13 | Realised FX on settlement: rate date, account, and whether to lift D-82 and D-127 | T-19i | Posting-date rate; FX gain/loss account; lift both once approved |
| BT-14 | Reconciliation sign-off: frequency, who signs, can a signed reconciliation be reopened | T-19b | Monthly per account; finance manager not the preparer; final once signed |
| BT-15 | VAT on bank charges and on petty cash vouchers (tax advisor) | T-19d, T-19e | Tax codes per line, as P2P; confirm with the advisor |
| BT-16 | Petty cash: one GL account per float or shared; float amounts; voucher limits; replenishment trigger | T-19e | One GL account per float; limits set by the owner |
| BT-17 | Numbering: PAY, XFER, PCV, PDC series, yearly reset, allocated at posting | T-19a | As proposed |
| BT-18 | Fraud controls: cooling-off period after bank detail changes, duplicate payment detection (same supplier, amount, reference) | T-19a | Refuse duplicates by default; cooling-off days set by the owner |
| BT-19 | Facilities, guarantees, LCs: in Wave 4 or later; their accounting (commissions, margins) | T-19g | Records only, after the MVP |
| BT-20 | Forecast assumptions: horizon, collection delay, which balances it starts from | T-19h | 13 weeks from the last reconciled balances, due dates as they are |

Write-offs (S-17 from ADR 0007) remain DECISION NEEDED and are not part of this plan.

## 13. Implementation sequence (PROPOSED)

| Slice | Contents | Blocked by |
| --- | --- | --- |
| **T-19a** (first slice, section 14) | Banks and bank accounts linked to GL accounts, signatories; supplier payments from AP open items with approval and release, `payment_allocations` and `ap_open_items.settled_amount`, posting, reversal; customer receipts tied to a bank account; bank GL accounts locked (`BANK`); base currency only | BT-2 to BT-7, BT-17, BT-18 (defaults only) |
| T-19b | Statement import (CSV, MT940), matching rules, unmatched lists, reconciliation with sign-off | BT-10, BT-12, BT-14 |
| T-19c | Payment runs from the proposal; cheque register for issued cheques; payment files for download | BT-10 |
| T-19d | Transfers, bank charges and other receipts (also created from statement lines); cash accounts and cash position | BT-8, BT-9, BT-15 |
| T-19e | Petty cash imprest | BT-16, BT-15 |
| T-19f | Post-dated cheques | BT-11 |
| T-19g | Facilities, guarantees, letters of credit (records) | BT-19 |
| T-19h | 13-week cash-flow forecast and treasury position (computed) | BT-20 |
| T-19i | Realised FX on payments and receipts; foreign bank accounts | BT-13 |
| T-19j | Web: banking repository (`mock` and `http`), 04.01, 04.03, 04.04, 04.05 (then the rest) on the API in http mode; no `localStorage` in http mode; demo unchanged | T-19a, after each server slice |

## 14. Smallest vertical slice T-19a and acceptance criteria (PROPOSED)

In HOLD-01, OMR only:

1. A `bank.manage` holder creates a bank and a bank account linked to GL 1011 (one GL account per bank account; the database
   refuses a second link and a GL account of another company); account numbers are masked in DTOs and audit rows.
2. An AP clerk creates a draft payment to a supplier from open AP items (or the payment proposal), not above what is open, none on
   hold.
3. A `payment.approve` holder who is not the creator approves it within their limit (`decideApproval`, base currency).
4. A signatory of the bank account who is neither creator nor approver releases it: one journal Dr 2010, Cr 1011, PAY number at
   posting, exactly once; the items' settled amounts rise and close when fully paid.
5. Reversing the payment releases the allocations, reopens the items and posts the equal and opposite journal.
6. The AP reconciliation still holds; a manual journal to 1011 is refused once it is a `BANK` account; customer receipts post only
   to bank GL accounts that have a bank account.
7. Every step is audited; company isolation and SoD are tested in the service and in the database.

**Acceptance (PROPOSED):** AP open items equal the AP control account after every step; no payment posts without an approval and a
release by different people (service and database tests); amounts are decimal and match to the baisa; demo mode unchanged.

## 15. Dependencies and risks

| Risk | Mitigation (PROPOSED) |
| --- | --- |
| Payment fraud (changed bank details, duplicate payments, self-approval) | Three-person SoD, masked details, cooling-off and duplicate checks (BT-4, BT-18), database backstops |
| Browser-decided approval tiers mistaken for policy | Not adopted; server decides; owner sets thresholds (BT-5) |
| Statement files are untrusted input | Parsed on the server with limits, never executed; duplicate and balance checks |
| Book side of reconciliation polluted by manual journals | `BANK` control accounts (BT-7) |
| Opening balances of 1011 and 1012 predate the sub-ledger | Reported separately, as for AP and AR |
| No scheduler for alerts and runs | Computed on request until B6 |
| Approval chains and joint signatures not yet defined | One approval plus a different releaser until B6 |
| Migrations not applied to any hosted database | Unchanged rule: nothing applied without owner approval |

## 16. Governance corrections (applied with the approval of T-19a)

The task register [04](../governance/04-phases-and-task-tracking.md) says "Status is as of `main` at `6e24006`" and lists T-18a to
T-18h as built on branches; PRs #26 to #33 merged them (`main` at `a6ac69b`). Proposed text:

| Row | Says | `main` shows | Proposed text |
| --- | --- | --- | --- |
| Header | `6e24006` | `a6ac69b` | update the commit |
| C module waves | "T-18a … T-18h built on branches" | merged, PRs #26 to #33 | "Wave 3 merged (T-18a to T-18h, PRs #26 to #33)" |
| T-18 to T-25 | "**T-18a built** on branch …" | merged | "T-18a to T-18h merged (PRs #26 to #33); T-19 assessed (ADR 0008), T-19a approved and built; T-20 to T-25 not started" |

Applied on 2026-12-16 with the T-19a change.

## 17. Unrelated issues found (reported, not fixed)

- `ap_open_items` has no settled amount while `ar_open_items` has one; the asymmetry is closed by T-19a, not before.
- The banking web module computes approval tiers and GL entries in the browser; it stays demo data until T-19j.

## 18. T-19a as built (2026-12-16)

Defaults D-129 to D-138 in the [owner decisions register](../governance/09-owner-decisions-register.md), each "Owner may change".

- **Domain** (`packages/domain/src/treasury.ts`): `TREASURY_ROLE_ACTIONS` / `canTreasury`, `paymentAllocationErrors`, `payInFull`,
  `signatoryErrors`, `supplierPaymentPostingLines` (rule TR-PAY-1), `settle`, `maskAccountNumber`; `CONTROL_VOUCHER_TYPES` gains
  PAYMENT on AP and the new `BANK` kind (PAYMENT and RECEIPT).
- **Database** (migrations 0036-0037, rollback scripts in `apps/api/rollback/`): RLS tables 56-60 `banks`, `bank_accounts`,
  `bank_account_signatories`, `supplier_payments`, `payment_allocations` (no DELETE grant); `ap_open_items.settled_amount`; the
  `BANK` control kind. Guards: a bank account on one active reconcilable asset posting account of its company in its currency
  (unique); the request handler may mark that account BANK once, never unmark it; signatories are members of the company
  (`treasury_member_name`, the one narrow SECURITY DEFINER helper, scoped to the caller's company), never deleted; the payment
  status flow, its approved request decided by someone other than the creator, and release by neither creator nor approver who is
  an active signatory within limit on the payment date; lines added only to drafts, with the item's sign, only released afterwards;
  AP items settled exactly by the released lines in force, closed exactly when fully settled, reversed only while unpaid; the
  control-line guard (PAYMENT on AP and BANK, RECEIPT on BANK) and the receipt guard (BANK accounts of an active bank account).
- **API** (`apps/api/src/treasury/`, `routes/treasury.ts`): `/v1/banks`, `/v1/bank-accounts` (+ `/:id/close`, `/:id/signatories`,
  `/:id/signatories/:signatoryId/deactivate`), `/v1/payables/payments` (create, patch, submit, approve, reject, post, reverse,
  cancel). AP invoices and notes with payments are not reversed; aging, proposal and reconciliation use what is still open.
- **Seed:** "Muscat Demo Bank SAOG (demo)", account BA-OPER on 1011 (marked BANK), signatories demo-cfo and demo-finance.
- **Web:** Finance 16.02 in http mode shows the bank accounts (masked) and supplier payments with their actions, and what each
  open item still owes. Module 04 stays demo data until T-19j.
- **Tests:** `apps/api/src/treasury.test.ts` (acceptance criteria of section 14, the database backstops, isolation and audit),
  `packages/domain/src/treasury.test.ts`, the web repository test.

## 19. T-19b plan: bank statements and reconciliation (APPROVED 2026-12-16)

Assessed on 2026-12-16, `main` at `8d42e65` (T-19a merged, PR #34). Blocked by BT-10, BT-12 and BT-14; the recommended defaults
below are recorded as D-139 to D-147, each "Owner may change" (approved 2026-12-16; as built in section 20).

**What exists:** bank accounts on one `BANK` GL account each (T-19a); PAY and RCPT journals post to those accounts; nothing else
does (manual journals are refused). The demo seed has no opening balance on 1011, so the book side starts at zero. The web's
04.05 reconciliation screen is browser demo data with a simulated "match score"; it stays so until T-19j.

**Proposed defaults (DECISION NEEDED, recommendation shown):**

| Id | Subject | Recommended default |
| --- | --- | --- |
| D-139 | Formats (BT-10) | CSV with a column mapping saved per bank account (date, value date, amount or debit/credit columns, reference, counterparty, description; decimal point "."), and MT940 (`:20:`, `:25:`, `:28C:`, `:60F/M:`, `:61:`, `:86:`, `:62F/M:`). camt.053 later. Parsed on the server by pure functions in `@artify/domain`, never executed; at most 1 MB and 5,000 lines per file |
| D-140 | Statement checks (BT-10) | Refused, not flagged: a currency other than the account's; lines that do not sum to closing − opening; an opening balance that differs from the previous statement's closing balance (the first statement of an account may open at any balance); a statement date not after the last one; a repeated file (same account, statement date and hash of the lines). Statements and lines are insert-only |
| D-141 | Sign convention | A statement line is signed from the bank's view of the account: money in (credit on the statement) is positive and matches a debit to the bank GL account; money out is negative and matches a credit |
| D-142 | Automatic matching (BT-12) | Run on request by a person, never on a schedule. Rule R1: same amount and the PAY or RCPT number in the line's reference or description; rule R2: same amount and value date within ±3 days of the journal date, with exactly one candidate on each side. Each match records its rule and who ran it. Nothing else is automatic |
| D-143 | Manual matching (BT-12) | One-to-one, one-to-many and many-to-one by a person, only when the amounts sum exactly (no tolerance, no partial matches). A line is in at most one match. A match can be undone until a signed reconciliation covers it |
| D-144 | Book side | The bank GL account's posted journal lines (debit positive, credit negative), whatever the voucher: payments, receipts and their reversals. A journal line that is matched cannot be reversed: unmatch first (checked in `postReversal` and by the database) |
| D-145 | Reconciliation (BT-14) | Per bank account and statement: book balance at the statement date + bank-only lines (not yet in the books, e.g. charges until T-19d) − book-only lines dated up to the statement date (outstanding payments and receipts) must equal the statement closing balance; the unexplained difference must be zero to submit. Reconciling items are listed, not posted |
| D-146 | Sign-off (BT-14) | Prepared by a `bank.reconcile` holder, signed off by a `bank.signoff` holder who is not the preparer; final once signed (never reopened); statements reconciled in date order; frequency is not enforced (monthly is the intent, recorded only, no scheduler) |
| D-147 | Roles | `statement.import` and `bank.reconcile`: finance_manager, cfo, admin; `bank.signoff`: cfo, finance_manager, admin (never your own); ap_clerk, ceo, coo and auditor view only |

**Data model (PROPOSED):** RLS tables 61-66: `bank_statement_formats` (CSV mapping per bank account), `bank_statements` (account,
number, statement date, period, opening and closing balance, currency, format, file hash, imported by), `bank_statement_lines`
(line no, booking and value date, signed amount, reference, counterparty, description; insert-only), `bank_matches` and
`bank_match_items` (a match with its rule and who made it; items pointing at statement lines or journal lines of the bank GL
account), `bank_reconciliations` (account, statement, book balance, bank balance, outstanding and bank-only totals, difference,
prepared by, signed by, status DRAFT, SUBMITTED, SIGNED). Database guards: items of one match belong to the same bank account and
company and sum to zero across the two sides; a line is matched once; a journal line is of the account's GL account and posted;
nothing covered by a SIGNED reconciliation changes; a reversal of a journal with a matched line on a bank account is refused;
statement balances and line sums as in D-140.

**API (PROPOSED):** `/v1/bank-accounts/:id/statement-format` (GET, POST), `/v1/bank-statements` (GET, POST import with the file as
text), `/v1/bank-statements/:id` (GET, with lines and match state), `/:id/auto-match`, `/v1/bank-matches` (POST manual),
`/v1/bank-matches/:id/undo`, `/v1/bank-accounts/:id/unmatched` (both sides), `/v1/bank-reconciliations` (POST prepare for a
statement, GET), `/:id/submit`, `/:id/sign-off`, `/:id/reject`.

**Web (PROPOSED):** Finance 16.04 Cash & Bank in http mode shows a server panel: bank accounts, statement import (paste or choose a
file, CSV or MT940), statement lines with match state and rule, unmatched book lines, manual match, and the reconciliation with
prepare, submit and sign-off. Module 04 stays demo data until T-19j.

**Acceptance (PROPOSED):** in HOLD-01, OMR:

1. An MT940 and a CSV statement for BA-OPER are imported; a wrong opening balance, a currency mismatch, unbalanced lines or a
   repeated file are refused.
2. Auto-match pairs a released PAY and a posted RCPT with their statement lines by R1, and a line without a reference by R2 only
   when it has a single candidate; a bank charge line stays unmatched.
3. A person matches one statement line to two receipts by sum; an unequal sum is refused.
4. The reconciliation shows the bank-only charge and an outstanding payment, difference zero; it is submitted by the preparer and
   signed off by someone else; the preparer cannot sign it; afterwards its matches cannot be undone.
5. Reversing a payment whose journal line is matched is refused until it is unmatched (service and database).
6. Company isolation, audit of every step, and decimal amounts to the baisa; demo mode unchanged.

## 20. T-19b as built (2026-12-16)

Defaults D-139 to D-147 in the [owner decisions register](../governance/09-owner-decisions-register.md), each "Owner may change".

- **Domain** (`packages/domain/src/bankStatements.ts`): `parseMt940`, `parseCsvStatement` and `csvMappingErrors` (text only, 1 MB
  and 5,000 lines), `statementErrors` and `statementFingerprint` (D-140), `autoMatch` (R1, R2, single candidate on both sides),
  `manualMatchErrors` (exact sums), `reconciliationFigures`; treasury actions `statement.import`, `bank.reconcile`, `bank.signoff`.
- **Database** (migrations 0038-0039, rollback scripts in `apps/api/rollback/`): RLS tables 61-66 `bank_statement_formats`,
  `bank_statements`, `bank_statement_lines`, `bank_matches`, `bank_match_items`, `bank_reconciliations` (no DELETE grant;
  statements and lines without UPDATE). Guards: statements on an active account of the company in its currency, after the previous
  one and opening at its closing balance (the first at the book balance before its first day, `bank_book_balance_before`); lines
  within the statement's dates and after the previous statement; at commit, a statement has exactly its line count summing to
  closing − opening; match items are statement lines of the account or posted journal lines of its GL account at their own
  amounts, a line in one active match only, and at commit an active match balances; a match is only undone, never while a signed
  reconciliation covers it; reconciliations move DRAFT → SUBMITTED → SIGNED (or back to DRAFT), submitted by the preparer, signed
  by someone else in statement order, final once signed; a journal with a matched bank line is not reversed.
- **API** (`apps/api/src/treasury/statements.ts`, `routes/bankStatements.ts`): `/v1/bank-accounts/:id/statement-format` (GET,
  POST), `/v1/bank-accounts/:id/unmatched`, `/v1/bank-statements` (GET, POST import), `/:id`, `/:id/auto-match`,
  `/v1/bank-matches` (POST), `/:id/undo`, `/v1/bank-reconciliations` (GET, POST prepare), `/:id`, `/:id/submit`, `/:id/sign-off`,
  `/:id/reject`. `postReversal` refuses a journal with a matched bank line.
- **As built, beyond the plan:** the demo ledger holds an opening balance on 1011 from before the sub-ledger (OMR 5,130,000), so the
  first statement opens there (D-140). Reconciliation figures are computed as at the statement date (D-145), so a payment cleared
  by a later statement stays outstanding in the earlier reconciliation and a signed one keeps its figures. The CSV delimiter is
  stored as COMMA or SEMICOLON.
- **Web:** Finance 16.04 in http mode shows the statements of the bank account, import (file or pasted text, MT940 or CSV), the
  CSV column mapping, statement lines with their match rule, unmatched book lines, manual matching by sum, and the reconciliation
  with prepare, submit, sign-off and reject. Module 04 stays demo data until T-19j.
- **Tests:** `apps/api/src/bankStatements.test.ts` (acceptance criteria of section 19, database backstops, isolation, audit),
  `packages/domain/src/bankStatements.test.ts`, the web repository test.

## 21. T-19c plan: payment runs, cheques and payment files (APPROVED 2026-12-16, built: section 22)

Assessed on 2026-12-16, `main` at `5906c35` (T-19b merged, PR #35). Blocked by BT-10 and BT-18. The defaults below would be
recorded as D-148 to D-157, each "Owner may change", only once the owner approves this plan. Nothing here is built.

**What exists:** single supplier payments (T-19a), entered, approved and released one by one, OMR only; the read-only payment
proposal (`paymentProposal`, T-17g) groups due open items by supplier; statements and reconciliation (T-19b). Suppliers have no
bank details on the server, the payment has no method (it is an unspecified bank transfer) and nothing produces a file. The web's
04.03 payment run and cheque screens are browser demo data until T-19j.

**Gap:** paying many suppliers at once from the proposal, cheques as a payment method with a gap-free register, and a file the
bank can take, which needs supplier bank details that someone has checked.

**Proposed defaults (DECISION NEEDED, recommendation shown):**

| Id | Subject | Recommended default |
| --- | --- | --- |
| D-148 | Payment runs | A run is built by a `payment.enter` holder from the proposal as at a pay-by date, for one bank account and payment date; the person picks which proposed suppliers to include (all by default). It creates one draft supplier payment per supplier with the proposal's items, each going through the T-19a rules (held items refused, an item in one open payment only, lines fixed). The run has a number (PRUN, allocated at creation) and a status (DRAFT, SUBMITTED, APPROVED, RELEASED, CANCELLED, or PARTLY when some payments were taken out) |
| D-149 | Approval and release of a run | Unchanged per payment: every payment still has its own approved request and its own release. A run only acts on all its payments at once: approval by one `payment.approve` holder who is not the run's creator, **within their limit on the run's total** as well as on each payment (splitting does not get round a limit); release by an active signatory of the account who is neither creator nor approver, within their signing limit on the run's total. A payment refused inside a run stops the whole action (all or nothing) |
| D-150 | Taking a payment out of a run | Before release, a payment can be cancelled (its items return to the proposal) with a reason; the run's total is recomputed and a new approval is needed if it was approved. After release, a payment is corrected only by reversal (T-19a, D-135) |
| D-151 | Payment method | Each payment has a method: TRANSFER (default) or CHEQUE, set at entry and fixed after approval. A run has one method. Cash payments are T-19d |
| D-152 | Cheque books and the cheque register | A cheque book is recorded per bank account with its number range by a `bank.manage` holder. At release a CHEQUE payment takes the next unused number of the account's active book (gap-free, in order); the cheque is ISSUED with payee, amount and date. A spoiled leaf is recorded VOID with a reason and never reused. Voiding an issued cheque is done only by reversing its payment. A cheque counts as presented when its payment's journal line is matched to a statement line (R1 also looks for the cheque number). No printing |
| D-153 | Supplier bank details (BT-4, BT-18) | A supplier may have bank accounts (bank name, SWIFT/BIC, account number or IBAN, currency, beneficiary name), entered or changed by a `supplier.bank` holder and **verified by a different person** before they can be used; any change makes them unverified again. Numbers are stored whole and shown masked to the last four characters everywhere but the entry form; every change is audited masked. A TRANSFER payment names one verified supplier bank account at entry; it is checked again at approval and release. Cooling-off days after a change: setting kept per company, default 0 until the owner names a number |
| D-154 | Payment files (BT-10) | Generated on the server for a released run of TRANSFER payments, for download only; nothing is sent to a bank. Formats: ISO 20022 `pain.001.001.03` (XML) and a plain CSV (one row per payment). The file holds the full account numbers, so its download needs `payment.file`, is audited, and the file's hash, format and who made it are kept (the file itself is not stored). A second download of the same run needs a reason and is recorded as a duplicate |
| D-155 | Duplicate payments (BT-18) | Besides D-134: a run refuses a supplier who already has a payment not yet released or cancelled; a payment to the same supplier for the same amount on the same date as a released one needs a reason |
| D-156 | Roles | `payment.enter` (runs): ap_clerk, finance_manager, cfo, admin; `supplier.bank` (enter details): ap_clerk, finance_manager, admin; `supplier.bank.verify`: finance_manager, cfo, admin (never your own entry); `payment.file`: finance_manager, cfo, admin; `bank.manage` adds cheque books. CEO, COO and auditor view only |
| D-157 | Currency | OMR only, as D-138; foreign payments wait for T-19i |

**Data model (PROPOSED):** RLS tables 67-71: `payment_runs` (number, bank account, payment date, pay-by date, method, totals,
status, created, approved and released by), `supplier_bank_accounts` (supplier, bank name, SWIFT, number, IBAN, currency,
beneficiary, verified by and at, active), `cheque_books` (bank account, first and last number, next number, status),
`issued_cheques` (book, number, payment, payee, amount, date, status ISSUED or VOID, void reason), `payment_files` (run, format,
hash, duplicate flag, reason, generated by and at). New columns on `supplier_payments`: `run_id`, `method`,
`supplier_bank_account_id`. Migrations 0040 (generated) and 0041 (custom: RLS, grants, guards), with rollback scripts.

**Database guards:** a cheque number is unique per account and within its book's range, issued in order without gaps; an issued
cheque belongs to a released CHEQUE payment of the same account and amount; a VOID cheque never returns; a TRANSFER payment is
released only to a verified supplier bank account of its supplier, unchanged since approval; supplier bank details record who
verified them and that it is not who entered them; a run's payments share its bank account, date and method; `payment_files`
is insert-only.

**API (PROPOSED):** `/v1/payables/payment-runs` (GET, POST build), `/:id`, `/:id/submit`, `/:id/approve`, `/:id/release`,
`/:id/cancel`, `/:id/file?format=pain001|csv` (POST, returns the file); `/v1/suppliers/:id/bank-accounts` (GET, POST),
`/v1/supplier-bank-accounts/:id` (PATCH), `/:id/verify`; `/v1/bank-accounts/:id/cheque-books` (GET, POST),
`/v1/cheque-books/:id/void-leaf`; `/v1/cheques` (register, filter by account and status).

**Web:** Finance 16.02 in http mode gains a payment-run panel (build from the proposal, act on the run, download the file), the
cheque register, and supplier bank details with verification. Module 04 stays demo data until T-19j.

**Acceptance criteria:**
1. A run built from the proposal creates one draft payment per picked supplier with the proposal's items; held items and suppliers
   with an open payment are left out with the reason.
2. The run is approved only by someone other than its creator within their limit on the run's total, and released by a signatory
   who is neither, within their signing limit on the total; every payment then posts once with its PAY number (TR-PAY-1).
3. A CHEQUE run issues gap-free cheque numbers from the account's book at release; a spoiled leaf is voided with a reason; the
   database refuses a reused, skipped or out-of-range number.
4. A TRANSFER payment is refused at entry, approval and release unless its supplier bank account is verified by someone other than
   who entered it; a change to the details makes them unverified.
5. The pain.001 and CSV files of a released run contain exactly its payments and totals; downloads are audited, a repeat needs a
   reason and is marked duplicate; account numbers stay masked in the API and audit log.
6. A cheque's payment matched on a statement shows the cheque as presented; reversing the payment voids the cheque.
7. Isolation (other company, other tenant), permissions and the rollback tests pass as for every table since T-09.

**Out of scope:** sending files to a bank or any host-to-host link; cheque printing; WPS salary files (HR); foreign payments
(T-19i); cash payments and transfers (T-19d); post-dated cheques issued (T-19f); approval chains or joint signing (B6).

## 22. T-19c as built (2026-12-16)

Defaults D-148 to D-157 in the [owner decisions register](../governance/09-owner-decisions-register.md), each "Owner may change".

- **Domain** (`packages/domain/src/paymentRuns.ts`): `planPaymentRun` (who is paid from the proposal and why the others are left
  out: not picked, foreign currency, nothing due, an open payment, no single verified bank account), `ibanIsValid` (mod 97),
  `supplierBankDetailErrors`, `chequeBookErrors` (at most 1,000 leaves), `formatChequeNumber` (six digits), `pain001Xml`
  (pain.001.001.03), `paymentCsv` (CRLF, cells that a spreadsheet would read as a formula are prefixed), `paymentFileErrors`;
  treasury actions `supplier.bank`, `supplier.bank.verify`, `payment.file`.
- **Database** (migrations 0040-0041, rollback scripts in `apps/api/rollback/`): RLS tables 67-71 `supplier_bank_accounts`,
  `payment_runs`, `cheque_books`, `issued_cheques`, `payment_files` (no DELETE grant; `payment_files` insert-only);
  `supplier_payments` gains `run_id`, `method`, `supplier_bank_account_id`, `bank_details_verified_at`. Guards: bank details
  verified by someone other than their last editor, any change clears the verification; a TRANSFER payment names an active
  verified account of the same supplier and currency at entry and submission, records its verification time at approval, and
  release refuses it if the details changed since; a CHEQUE payment has no supplier account, and once POSTED exactly one ISSUED
  cheque for its amount (deferred check); a run is approved only by someone other than its creator with `approved_total` equal to
  its live total and every payment approved, released only by a third person who is an active signatory within limit on the total
  with every payment posted; cheque books do not overlap, one ACTIVE book per account, the next number moves by one only once that
  cheque exists, EXHAUSTED exactly when used up; a cheque takes the book's next number, is ISSUED for a posted cheque payment of the
  same account and amount or entered VOID as a spoiled leaf, and becomes VOID only once its payment is reversed; a payment file
  belongs to a released TRANSFER run, its sequence follows the previous one, a repeat is marked duplicate, and its count and total
  equal the posted payments.
- **API** (`apps/api/src/treasury/paymentRuns.ts`, `cheques.ts`, `supplierBanks.ts`, `routes/paymentRuns.ts`):
  `/v1/payables/payment-runs` (GET, POST build), `/preview`, `/:id`, `/:id/submit`, `/withdraw`, `/approve`, `/reject`,
  `/release`, `/cancel`, `/:id/payments/:paymentId/remove`, `/:id/file`; `/v1/supplier-bank-accounts` (GET), `/v1/suppliers/:id/
  bank-accounts` (POST), `/v1/supplier-bank-accounts/:id` (PATCH), `/:id/verify`; `/v1/bank-accounts/:id/cheque-books` (GET,
  POST), `/v1/cheque-books/:id/void-leaf`, `/v1/cheques`. Payments of a run are acted on only through the run (the single payment
  routes refuse them). Automatic statement matching (R1) also matches a cheque number (`NCHK001003` on an MT940 line).
- **As built, beyond the plan:** a run has no PARTLY status: taking a payment out of an APPROVED run sends the run back to
  SUBMITTED with its approval cleared, and the last payment cannot be taken out (cancel the run instead). A submitted run can be
  withdrawn to draft. `cfo` holds `supplier.bank.verify` and `payment.file` but not `supplier.bank` (D-156). The file route is not
  idempotent on purpose, so the full account numbers in the file never reach the idempotency store; the audit log and DTOs keep
  numbers masked. `checkNow` in `finance/ledger.ts` defers constraints again after its immediate check, so deferred checks inside a
  release (the cheque check) run at commit. The PRUN number series is seeded. No cooling-off setting is stored yet: the default is 0
  days (D-153), so none applies until the owner names a number.
- **Web:** Finance 16.02 in http mode shows the payment runs (build from the server's preview with who is left out and why, submit,
  approve, reject, withdraw, release, take a payment out, cancel, pain.001 or CSV download with a reason for a repeat and the hash
  of every file built), supplier bank details (masked, add, change, verify, deactivate), cheque books and the cheque register with
  presented cheques; the payments panel shows the method, the payee account (masked) or the cheque number. Module 04 stays demo
  data until T-19j.
- **Seed:** verified bank details (fictional IBANs, demo SWIFT `DEMOOMRX`) for SUP-0001 to SUP-0003, entered by demo-ap and verified
  by demo-finance.
- **Tests:** `apps/api/src/paymentRuns.test.ts` (acceptance criteria of section 21, database backstops, isolation, audit, no full
  IBAN in the audit log or the idempotency store), `packages/domain/src/paymentRuns.test.ts`, the web repository test.

## 23. T-19d plan: transfers, bank charges and interest, other receipts, cash accounts and the cash position (APPROVED 2026-12-16, built: section 24)

Assessed on 2026-12-16, `main` at `42f7038` (T-19c merged, PR #36). Blocked by BT-8, BT-9 and BT-15. The defaults below would be
recorded as D-158 to D-167, each "Owner may change", only once the owner approves this plan. Approved by the owner on 2026-12-16
("Approve T-19d plan"); what was built, and where it differs, is in section 24.

**What exists:** one bank account in the demo (`BA-OPER` on GL 1011, a BANK control account); supplier payments (T-19a, T-19c) and
customer receipts (T-18c) are the only postings that may touch it; statements are imported and reconciled (T-19b), and a statement
line with no book entry (a bank charge, interest, a refund) can only stay a reconciling item, because nothing may post it. GL 1012
(NBO payroll account) exists in the chart with no bank account record; 1015 is the HQ petty cash imprest (T-19e). The demo chart has
**no bank charges expense account, no interest income account and no transit account**.

**Gap:** moving money between the company's own accounts, booking what the bank took or paid (charges, interest) and money received
from someone who is not a customer, ideally straight from the statement line; a cash account that is not a bank; one view of the
cash the company holds.

**Proposed defaults (DECISION NEEDED, recommendation shown):**

| Id | Subject | Recommended default |
| --- | --- | --- |
| D-158 | Accounts (BT-8) | Nothing is invented. A new per-company `treasury_settings` row holds the bank charges expense account and the interest income account, chosen from active posting accounts that are not control accounts by a `bank.manage` holder (audited). Until both are set, charges and interest are refused with a message saying which setting is missing. The demo seed sets neither; the tests set them. The owner names the real accounts (and may add them to the chart through Finance) |
| D-159 | Transfers between own accounts (BT-9) | One step: Dr destination, Cr source, both active bank or cash accounts of the same company and currency (OMR), on one date, posted once with an XFER number (rule `TR-XFER-1`). No transit account until the owner names one (then a two-step transfer with value dates can be added). Money leaves the source account, so a transfer follows the payment rule: entered (`transfer.enter`), approved within limit by someone else, released by a third person who is an active signatory of the **source** account within limit. Reversal by a reversing journal through the transfer |
| D-160 | Bank charges and interest (BT-15) | Entered by a `bank.entry` holder, by hand or from an unmatched statement line (then amount, date and reference come from the line and the posted entry is matched to it at once). A charge posts Dr charges expense (net) and Dr input VAT per tax code, Cr bank (`TR-CHG-1`); interest posts Dr bank, Cr interest income, with no VAT (`TR-INT-1`). Posted by someone other than its creator (two people, no signatory: the bank has already moved the money). BNK number at posting |
| D-161 | VAT on charges (BT-15) | Each charge line takes a tax code from the Finance tax codes, as P2P lines; default none selected, so the person must choose. Confirm the treatment with the tax advisor (the plan does not decide it) |
| D-162 | Other receipts | Money received that is not from a customer of the master (refunds, deposits returned, insurance, sundry income). Entered by a `bank.entry` holder with one or more lines: credit account (active posting account, never a control account: not AR, AP, GR/IR or BANK) and tax code (output VAT for taxable income). Posted by someone other than its creator: Dr bank or cash, Cr lines, Cr output VAT (`TR-ORC-1`), ORC number at posting. Can also be created from an unmatched statement credit line. Customer money always goes through receipts (T-18c), never here |
| D-163 | Cash accounts | A bank account record gets a kind, BANK (default) or CASH. A CASH account has no bank, number or IBAN, no statements and no cheque book; its GL account becomes a BANK control account like any other. Transfers may go between bank and cash accounts (a cash withdrawal or a deposit). Supplier payments with method CASH from a CASH account follow the T-19a three-person rule (D-151 left cash payments to T-19d); no file, no cheque. Petty cash floats and vouchers stay in T-19e |
| D-164 | Second demo account | The seed adds `BA-PAYR` on the existing GL 1012 (NBO payroll account, fictional number), so transfers can be shown. No new GL account is created |
| D-165 | Cash position | `GET /v1/treasury/position?asOf=` (read only): per bank and cash account the book balance at the date, the last statement's closing balance and date, the last signed reconciliation date, approved payments and transfers not yet released; totals in OMR. Nothing stored |
| D-166 | Roles | `transfer.enter`: finance_manager, cfo, admin (not ap_clerk); `bank.entry` (charges, interest, other receipts): finance_manager, admin, and the AP clerk only for charges; approving and posting by `payment.approve` holders (transfers) or `bank.entry` holders other than the creator (entries); `bank.manage` for the settings; CEO, COO and auditor view only |
| D-167 | Currency and numbering | OMR only, as D-138; new series XFER, BNK and ORC (BT-17), allocated at posting, yearly |

**Data model (PROPOSED):** RLS tables 72-75: `treasury_settings` (company, charges account, interest account, updated by),
`bank_transfers` (number, from and to account, date, amount, reference, status DRAFT, SUBMITTED, APPROVED, POSTED, REVERSED,
CANCELLED, created, approved and released by, journal), `bank_entries` (number, kind CHARGE, INTEREST or OTHER_RECEIPT, bank or cash
account, date, reference, statement line, status DRAFT, POSTED, REVERSED, CANCELLED, created and posted by, journal),
`bank_entry_lines` (account, description, net, tax code, VAT). New column `bank_accounts.kind`; new journal types `BANK_TRANSFER`
and `BANK_ENTRY` (not manual voucher types), the only additions allowed to post to BANK accounts. Migrations 0042 (generated) and
0043 (custom: RLS, grants, guards), with rollback scripts.

**Database guards:** a transfer's two accounts differ and belong to the same company and currency; it is POSTED only with an
approved request by someone other than its creator and a releaser who is neither and an active signatory of the source account
within limit; an entry is POSTED only by someone other than its creator; charge and interest entries post only to the accounts in
`treasury_settings` and the bank account's GL account; other-receipt lines never credit a control account; an entry made from a
statement line is of the line's account and amount and sign (charges and interest: debit line for a charge, credit line for
interest and other receipts), and that line is matched to the entry's bank journal line when it posts; a CASH account has no
statements or cheque books; posted documents are reversed, never changed; no DELETE grant.

**API (PROPOSED):** `/v1/treasury/settings` (GET, PATCH); `/v1/bank-transfers` (GET, POST), `/:id`, `/:id/submit`, `/approve`,
`/reject`, `/release`, `/reverse`, `/cancel`; `/v1/bank-entries` (GET, POST, also `fromStatementLineId`), `/:id`, `/:id/post`,
`/reverse`, `/cancel`; `/v1/treasury/position`; `POST /v1/bank-accounts` accepts `kind: CASH`.

**Web:** Finance 16.04 in http mode gains "Book this line" on unmatched statement lines (charge, interest or other receipt) and a
bank entries list; Finance 16.02 gains transfers next to payments, and a cash position panel (bank and cash accounts, book and bank
balances, last reconciliation). Module 04 stays demo data until T-19j.

**Acceptance criteria:**
1. A transfer from BA-OPER to BA-PAYR is entered, approved within limit by someone else and released by a signatory of BA-OPER who
   is neither; it posts once Dr 1012 Cr 1011 with its XFER number; the same person at two steps, an over-limit approval or release,
   or a release by a signatory of only the destination account is refused, also by the database.
2. A charge from an unmatched statement debit line posts Dr charges expense and input VAT, Cr bank, by someone other than its
   creator, and the line is matched at once; with the charges account not set it is refused and says so.
3. Interest from a statement credit line posts Dr bank, Cr interest income; an other receipt posts to the chosen non-control
   accounts with output VAT; a line crediting AR, AP, GR/IR or a bank account is refused, also by the database.
4. A reconciliation after booking the charge and interest from the statement has no bank-only items left for them.
5. A CASH account can be created, receives a transfer from a bank account, pays a supplier in cash under the three-person rule, and
   refuses a statement import and a cheque book.
6. The cash position as at a date equals the GL balance of each bank and cash account and shows the last statement and reconciliation.
7. Reversal of a posted transfer or entry reverses its journal once; an entry matched on a statement is not reversed (T-19b rule).
8. Isolation (other company, other tenant), permissions and the rollback tests pass as for every table since T-09.

**Out of scope:** transit accounts and value-dated transfers (until the owner names an account); foreign accounts and transfers
(T-19i); petty cash floats and vouchers (T-19e); post-dated cheques (T-19f); standing orders and sweeps; other payments that are not
to suppliers (expenses paid from the bank go through AP or a later slice); live bank connections.

## 24. T-19d as built (2026-12-16)

Built on branch `claude/eager-cerf-k8qrkr` with D-158 to D-167. Migrations 0042 (generated) and 0043 (custom: RLS, grants, guards)
with rollback scripts; not applied to any hosted database.

- **Domain** (`@artify/domain` `bankEntries.ts`): `transferErrors`, `transferPostingLines` (rule `TR-XFER-1`), `bankEntryErrors`,
  `entryAmounts`, `bankEntryPostingLines` (`TR-CHG-1`, `TR-INT-1`, `TR-ORC-1`), `positionTotals`; treasury actions
  `transfer.enter`, `bank.entry`, `bank.charge`; journal types `BANK_TRANSFER` and `BANK_ENTRY` (not manual voucher types), now the
  only additions to `CONTROL_VOUCHER_TYPES.BANK`; payment method `CASH`.
- **Database:** RLS tables 72-75 `treasury_settings`, `bank_transfers`, `bank_entries`, `bank_entry_lines` (insert-only lines, no
  DELETE grant); `bank_accounts.kind` (BANK or CASH; a CASH account has no bank, number or IBAN). Guards: settings accounts are active
  non-control posting accounts; a transfer is POSTED only with an approved `bank_transfer` request by someone other than its creator
  and a releaser who is neither and an active signatory of the source account within limit on the transfer date; an entry is POSTED
  only with a number, a journal and a poster other than the creator, its lines adding up, charges and interest on the accounts in the
  settings, and (from a statement line) of that line's account, sign and amount with an active match to its journal; one draft or
  posted entry per statement line (partial unique index); CASH accounts have no statements, cheque books or payment runs, and a
  supplier payment from a CASH account is method CASH and the reverse (the T-19a three-person rule applies).
- **API:** `/v1/treasury/settings` (GET; PATCH with `bank.manage`), `/v1/treasury/position?asOf=`, `/v1/bank-transfers` (create,
  submit, approve, reject, release, reverse, cancel), `/v1/bank-entries` (create by hand or `fromStatementLineId`, post, reverse,
  cancel); `POST /v1/bank-accounts` accepts `kind: CASH`; `/v1/approvals` refuses `bank_transfer`. Series XFER, BNK (charges and
  interest) and ORC (other receipts), allocated at posting. Posting an entry from a statement line matches the line at once (MANUAL).
- **Seed:** `BA-PAYR` on GL 1012 (fictional number) with the same signatories as `BA-OPER` (D-164). The treasury settings stay empty.
- **Web:** Finance 16.02 in http mode shows `TransfersPanel` and `CashPositionPanel`; Finance 16.04 shows `BankEntriesPanel` (with
  the treasury accounts editor) and a "Book" action on unmatched statement lines; supplier payments may be in cash from a CASH
  account; CASH accounts are left out of payment runs.

**Differences from the approved plan (recorded as built, Owner may change):**
1. **`transfer.enter` is also given to the AP clerk** (D-166 said finance_manager, cfo, admin). In the demo only the CFO and the
   finance manager sign on the bank accounts, and a transfer needs three different people (enter, approve, release by a signatory),
   so without a third role no transfer could ever be released.
2. **The CFO holds `bank.entry`**, so that someone other than the finance manager can post entries the finance manager created. The
   AP clerk holds `bank.charge` only (charges, never interest or other receipts), as planned.
3. **`payment_runs` refuses method CASH with `method::text <> 'CASH'`**: Drizzle applies pending migrations in one transaction and
   PostgreSQL does not allow a newly added enum value in DDL in that transaction.
4. **Reversals post in the earliest open period** (the existing ledger rule), which can be before the original's date; the cash
   position at a date reflects that. An entry matched on a statement is not reversed until its match is undone (T-19b rule).

## 25. T-19e plan: petty cash funds, vouchers, replenishment and counts (APPROVED 2026-12-16, built: section 26)

Assessed on 2026-12-16, `main` at `3d72919` (T-19d merged, PR #37). Blocked by BT-8, BT-15 and BT-16. The defaults below would be
recorded as D-168 to D-177, each "Owner may change", only once the owner approves this plan. (Approved and built: see section 26.)

**What exists:** T-19d cash accounts (`bank_accounts.kind` CASH, a BANK control GL account, no bank, statements or cheques) that
receive transfers from bank accounts and may pay suppliers in cash under the three-person rule. The chart has 1015 "HQ Petty Cash
Imprest" (a reconcilable current asset with a demo opening balance of OMR 120,000) and no cash account record on it in the seed.
Module 04 (04.06) shows petty cash as demo data only. The demo chart has **no petty cash difference (over/short) account**.

**Gap:** a float held by one named person, small expenses paid from it with a voucher and posted to the ledger by someone else,
replenishment of what was spent from a bank account, and a count that proves the cash on hand.

**Proposed defaults (DECISION NEEDED, recommendation shown):**

| Id | Subject | Recommended default |
| --- | --- | --- |
| D-168 | Funds (BT-16) | A petty cash fund is built on one active T-19d CASH account (so one GL account per fund) and has exactly one custodian, a member of the same company holding `pettycash.custodian`. A cash account carries at most one fund. Created and changed (custodian, limits, closing) by a `bank.manage` holder, audited. The seed creates no fund |
| D-169 | Float and limits (BT-16) | Each fund records its imprest amount and a per-voucher limit, both required and set by the `bank.manage` holder; nothing is assumed. A voucher above the per-voucher limit is refused. A voucher is also refused if it would take the fund's cash below zero (book balance less vouchers submitted and not yet posted). No automatic replenishment threshold until the owner sets one |
| D-170 | Vouchers | Entered by the fund's custodian only: date (not in the future), payee, receipt reference (no file storage yet), one or more lines (expense account: active posting account, never a control account; description; net; tax code; optional cost centre). Submitted, then posted by someone holding `pettycash.post` who is not the custodian (`TR-PC-1`: Dr expense lines, Dr input VAT, Cr the fund's GL account), with a PCV number at posting; or returned with a reason (the custodian may correct and resubmit) or cancelled. A posted voucher is reversed, never changed |
| D-171 | VAT on vouchers (BT-15) | Each line takes a tax code chosen by the custodian and checked by the poster; VAT-STD, VAT-ZERO, VAT-EXEMPT and VAT-OOS are allowed; VAT-RC is refused (a reverse charge needs a supplier invoice). Input VAT is claimed only on a STANDARD line. Confirm the treatment with the tax advisor |
| D-172 | Replenishment | Requested by the custodian or a finance user for **all** posted vouchers of the fund not yet replenished. It creates one T-19d transfer from a chosen bank account to the fund's cash account for exactly their total, which then follows the transfer rule (approved within limit by someone else, released by a third person who signs on the bank account). On release the vouchers are marked replenished; if the transfer is rejected, cancelled or reversed, they become unreplenished again. One open replenishment per fund |
| D-173 | Cash counts | The custodian records a count (amount on hand, date, optional note); the server computes the expected amount (the fund's GL balance at that date, less vouchers submitted and not posted) and the difference. A second person holding `pettycash.post` signs the count off. A difference is posted only on sign-off, by a finance manager or CFO, to the petty cash difference account set in `treasury_settings` (Dr or Cr the fund's GL account, `TR-PC-3`, PCD number); until that account is set (BT-8), a count with a difference can be recorded but not signed off, and says so |
| D-174 | Roles | `pettycash.custodian`: ap_clerk, finance_manager (a fund's custodian must hold it); `pettycash.post` (post vouchers, sign counts): finance_manager, cfo, admin, never for the fund they hold; fund setup with `bank.manage`; replenishment through the transfer roles; CEO, COO and auditor view only |
| D-175 | Fund account use | Supplier payments in cash and statement-free cash use stay with CASH accounts that carry no fund: a fund's cash account takes only vouchers, replenishment transfers, count differences, transfers out (returning cash to a bank) and reversals. A fund is closed only with no open vouchers, no open replenishment and a GL balance of zero (cash returned by a transfer) |
| D-176 | Existing balance | A fund created on an account with a balance (the demo 1015 has OMR 120,000) starts from that balance: counts compare with the GL balance, not with the imprest amount. The opening difference between the imprest amount and the balance is shown, never posted automatically |
| D-177 | Currency and numbering | OMR only, as D-138; new yearly series PCV (vouchers) and PCD (count differences), allocated at posting (BT-17) |

**Data model (PROPOSED):** RLS tables 76-79: `petty_cash_funds` (company, cash account, custodian, imprest amount, voucher limit,
status ACTIVE or CLOSED, open replenishment), `petty_cash_vouchers` (number, fund, date, payee, receipt reference, totals, status
DRAFT, SUBMITTED, RETURNED, POSTED, REVERSED, CANCELLED, created and posted by, journal, replenishment transfer, reason),
`petty_cash_voucher_lines` (account, description, net, tax code, VAT, cost centre; insert-only), `petty_cash_counts` (fund, date,
counted, expected, difference, status RECORDED or SIGNED, counted and signed by, difference journal). New columns
`treasury_settings.petty_cash_difference_account_id` and `bank_transfers.petty_cash_fund_id`. New journal type `PETTY_CASH` (not a
manual voucher type), allowed on BANK accounts. Migrations 0044 (generated) and 0045 (custom: RLS, grants, guards), with rollback
scripts.

**Database guards:** a fund's account is an active CASH account of the same company and carries one fund; its custodian is a member
holding the custodian action; a voucher is entered only by its fund's custodian, within the voucher limit, on non-control posting
accounts, and POSTED only with a number, a journal and a poster who is not the custodian or its creator; lines add up; a replenishment
transfer's amount equals the vouchers it covers and its destination is the fund's account; a count is SIGNED only by someone other
than the counter and, with a difference, only with the difference account set and its journal; a closed fund takes nothing; a fund's
account is refused for supplier payments, statements, cheque books and runs; no DELETE grant.

**API (PROPOSED):** `/v1/petty-cash/funds` (GET, POST), `/:id` (GET, PATCH, `/close`); `/v1/petty-cash/vouchers` (GET, POST),
`/:id/submit`, `/post`, `/return`, `/reverse`, `/cancel`; `/v1/petty-cash/funds/:id/replenish` (creates the transfer);
`/v1/petty-cash/counts` (GET, POST), `/:id/sign`; `PATCH /v1/treasury/settings` takes `pettyCashDifferenceAccountCode`.

**Web:** Finance 16.04 in http mode gains a petty cash panel: funds with imprest, cash on hand and unreplenished vouchers; vouchers
(enter, submit, post, return); "Replenish" (creates the transfer, shown in the 16.02 transfers panel); counts with the expected
amount and the difference. Module 04 stays demo data until T-19j.

**Acceptance criteria:**
1. A fund on a CASH account with a custodian, imprest amount and voucher limit is created by a `bank.manage` holder; a second fund on
   the same account, a custodian without the custodian action or a bank account is refused, also by the database.
2. The custodian enters a voucher with two lines (one VAT-STD); another person posts it: Dr expenses and input VAT, Cr the fund's GL
   account once with a PCV number; the custodian posting it, a voucher over the limit or beyond the cash on hand, VAT-RC or a control
   account line is refused, also by the database.
3. Replenishment creates one transfer for exactly the unreplenished vouchers; after its release the fund's balance is back where it
   was and the vouchers are replenished; rejecting or reversing the transfer makes them unreplenished again.
4. A count equal to the expected amount is signed off with nothing posted; a count with a difference is refused at sign-off until the
   difference account is set, then posts the difference once with a PCD number; the counter cannot sign their own count.
5. A fund's account refuses supplier payments, statements and cheque books; a fund with open vouchers or a balance cannot be closed.
6. Reversing a posted voucher reverses its journal once; a replenished voucher is not reversed (D-172: reverse the replenishment
   first).
7. Isolation (other company, other tenant), permissions and the rollback tests pass as for every table since T-09.

**Out of scope:** receipt images and file storage; employee cash advances and their settlement (an HR or expenses slice); several
currencies (T-19i); automatic replenishment thresholds or alerts; denominations in counts; module 04 screens (T-19j).

## 26. T-19e as built (2026-12-16)

Built on branch `claude/eager-cerf-k8qrkr` with D-168 to D-177. Migrations 0044 (generated) and 0045 (custom: RLS, grants, guards)
with rollback scripts; not applied to any hosted database.

- **Domain** (`@artify/domain` `pettyCash.ts`): `voucherErrors`, `voucherPostingLines` (rule `TR-PC-1`), `countResult`,
  `countDifferencePostingLines` (rule `TR-PC-3`), `fundCloseBlockers`; treasury actions `pettycash.custodian` (ap_clerk,
  finance_manager) and `pettycash.post` (finance_manager, cfo, admin); journal type `PETTY_CASH` (not a manual voucher type), added to
  `CONTROL_VOUCHER_TYPES.BANK`.
- **Database:** RLS tables 76-79 `petty_cash_funds`, `petty_cash_vouchers`, `petty_cash_voucher_lines` (insert-only),
  `petty_cash_counts`; columns `treasury_settings.petty_cash_difference_account_id` and `bank_transfers.petty_cash_fund_id`; no DELETE
  grant. Guards: a fund is on an active CASH account of its company (one fund per account) with a custodian who is a member; its
  account, code and company never change; the custodian changes only with no voucher open; it closes only with nothing open and a zero
  GL balance and stays closed. A voucher is entered by the fund's custodian, dated no later than today and within the voucher limit;
  submitted only within the cash not already spoken for; POSTED only with a number, a journal, lines that add up and a poster who is
  neither the creator nor the custodian; only DRAFT/SUBMITTED/POSTED moves listed in section 25 are allowed; it is reversed only
  while no live replenishment covers it. Lines are on active non-control posting accounts with a tax code that is not a reverse
  charge. A count is recorded by the custodian and SIGNED by someone else, with a difference only once the difference account is set
  and its journal exists. Money goes into a fund's account only by a replenishment of that fund (one open at a time), whose amount
  must equal the posted vouchers it covers when it is submitted or released. Supplier payments and bank entries are refused on a
  fund's account, and its GL account takes only `PETTY_CASH` and `BANK_TRANSFER` journals and reversals (journal-line guard).
- **API:** `/v1/petty-cash/funds` (GET, POST; `/:id` GET, PATCH; `/close`; `/replenish`), `/v1/petty-cash/vouchers` (GET, POST;
  `/:id/submit`, `/post`, `/return`, `/reverse`, `/cancel`), `/v1/petty-cash/counts` (GET, POST; `/:id/sign`, `/cancel`);
  `PATCH /v1/treasury/settings` takes `pettyCashDifferenceAccountCode`. Transfers show `pettyCashFundId`. Series PCV and PCD (seeded,
  padding 4), allocated at posting. No fund is seeded.
- **Web:** Finance 16.04 in http mode shows `PettyCashPanel` (`components/server/ServerPettyCash.tsx`): funds with imprest, limit,
  cash on the GL, cash spoken for and what is waiting for replenishment; vouchers (enter, submit, post, return, cancel, reverse);
  "Replenish" (the transfer then appears in the 16.02 transfers panel); counts with the expected amount and the difference; the
  difference account setting. Module 04 stays demo data until T-19j.

**Differences from the approved plan (recorded as built, Owner may change):**
1. **The custodian's role is checked when they act**, not when the fund is set up. Setting up or changing a fund checks only that the
   custodian is a member of the company (API and database). Request handlers cannot read other members' roles, and no second
   SECURITY DEFINER helper was added (`treasury_member_name` stays the only one; the new `petty_cash_is_member` is a plain function
   that uses it). Entering, submitting and counting require the session to be the fund's custodian and to hold `pettycash.custodian`.
2. **"Return" sends a submitted voucher back to DRAFT with a reason**; there is no RETURNED status. Lines are fixed at entry, so the
   custodian corrects a voucher by cancelling it and entering a new one.
3. **Counts can also be CANCELLED** (by the counter or a `pettycash.post` holder). A sign-off is refused when the expected amount has
   changed since the count (a voucher submitted or posted in between); the count is then cancelled and the cash counted again.
4. **A fund's GL account takes only `PETTY_CASH` and `BANK_TRANSFER` journals and reversals**, and money goes in only by a
   replenishment. A fund therefore starts from the cash account's balance before it is set up (D-176), and raising the float later
   (a larger imprest) has no route yet: the owner should decide how a top-up is approved.
5. **Rejecting a replenishment returns its transfer to DRAFT, still covering its vouchers** (D-172 said they become unreplenished);
   cancelling or reversing the transfer frees them, and the next replenishment picks them up again.
6. **Replenishment is entered by any `transfer.enter` holder** (the AP clerk, who may also be the custodian, the finance manager or
   the CFO); approval and release still need two other people under the transfer rule.

## 27. T-19f plan: post-dated cheques received and issued (APPROVED 2026-12-17, built: section 28)

Assessed on 2026-12-17, `main` at `8a622ce` (T-19e merged, PR #38). Blocked by BT-11. The defaults below would be recorded as D-178
to D-187, each "Owner may change", only once the owner approves this plan.

**What exists:** customer receipts (T-18c) are entered by one person and posted by another (Dr bank, Cr AR 1020, RCPT number), and
reversing one releases its allocations so the invoices are open again. Supplier payments by CHEQUE (T-19c) take the next leaf of the
account's active cheque book when they are released and post at once (Dr AP 2010, Cr bank, PAY number); the cheque register
(`issued_cheques`) records ISSUED or VOID leaves with a cheque date equal to the payment date. A journal with a bank line matched to
a statement is not reversed until the match is undone (D-144), and a signed-off reconciliation freezes its matches. Customers have a
manual credit hold. Module 04 (04.07) shows PDCs as demo data only. There is **no PDC receivable or PDC payable account** in the
demo chart, and none is assumed.

**Gap:** a register of cheques received from customers that are dated in the future and kept until they mature; depositing them as
a customer receipt; recording when they clear or bounce; and handing a supplier a cheque dated in the future without crediting the
bank before that date.

**Proposed defaults (DECISION NEEDED, recommendation shown):**

| Id | Subject | Recommended default |
| --- | --- | --- |
| D-178 | Received PDCs off the ledger (BT-11) | A cheque received from a customer is recorded in a register only: customer (base currency, active), drawee bank name, cheque number, amount, cheque date (maturity), date received, optional note. Nothing posts until it is deposited. Held cheques do **not** reduce the customer's open AR, aging or credit exposure (D-94/D-104 are unchanged); the register shows each customer's held total beside them. Entered by a `receipt.enter` holder with a CHQR number at entry (register numbering, yearly) |
| D-179 | Deposit | Only a HELD cheque, only on or after its cheque date, to an active bank account (not a cash account or a petty cash fund) chosen by the depositor. Depositing creates one DRAFT customer receipt (receipt date = deposit date, reference "Cheque {number}, {bank}") linked to the cheque, which is then posted under O2C-RCPT-1 by someone other than its creator, and allocated as any receipt. Cancelling that draft receipt returns the cheque to HELD |
| D-180 | Clearing | A DEPOSITED cheque whose receipt is POSTED is marked CLEARED by a `receipt.post` holder, or automatically when its receipt's bank line is matched to a statement line (T-19b). Cleared is final |
| D-181 | Bounce (BT-11) | A DEPOSITED cheque is marked BOUNCED with a reason and date by a `receipt.post` holder: a draft receipt is cancelled; a posted receipt is reversed (allocations released, invoices open again), the reversal dated the bounce date in its open period. The customer is put on credit hold ("Cheque {number} bounced"), released only through the existing credit hold change. Bank charges for the bounce are booked separately as a T-19d bank entry; nothing is charged to the customer (no customer charge document exists). A cleared cheque cannot bounce |
| D-182 | Bounce and reconciliation (changes D-144 for this case only) | When the bounced receipt's bank line is already matched to a statement line, even in a signed-off reconciliation, the reversal is **allowed**: the original deposit stays matched and the reversal is a new book item to be matched with the bank's return line. Every other reversal still needs the match undone first. Without this, a cheque that bounces after sign-off could never be recorded |
| D-183 | Returned and cancelled | A HELD cheque may be RETURNED to the customer (for example to be replaced) or CANCELLED (entered in error), with a reason, by a `receipt.enter` holder; an optional link records the cheque that replaces it. Nothing posts |
| D-184 | Issued PDCs (BT-11) | A single supplier payment by CHEQUE dated after today is a post-dated cheque. Once APPROVED it may be **issued**: the next leaf of the account's active book is taken now with status POST_DATED and cheque date = payment date, under the release rule (a signatory of the account within limit who neither entered nor approved the payment). Nothing posts and the AP items stay open but reserved by the payment. On or after the cheque date the payment is released as today (same three-person rule, the releaser may be the issuer), which posts Dr AP Cr bank on the cheque date and turns the leaf ISSUED. Ordinary release of a CHEQUE payment dated after today is refused (issue it as a PDC). Payment runs are unchanged: their cheques are written at release only |
| D-185 | Stopping an issued PDC | Before release, a POST_DATED leaf may be voided with a reason by a `payment.release` holder (the supplier returned it or it is stopped); the payment goes back to APPROVED and a new issue takes a new leaf. A released payment's cheque is voided only by reversing the payment (D-152 unchanged) |
| D-186 | Maturity list | `GET /v1/cheques/received/due` and the issued PDC list are computed on request: held cheques due within N days (default 7) or overdue, and post-dated issued cheques due. No scheduler, no alerts (B6) |
| D-187 | Currency and numbering | OMR only, as D-138; new yearly series CHQR (received cheque register, allocated at entry). Issued PDCs keep the cheque book number and take the PAY number at release |

**Data model (PROPOSED):** RLS table 80 `received_cheques` (company, number, customer, drawee bank, cheque number, amount, cheque
date, received date, status HELD, DEPOSITED, CLEARED, BOUNCED, RETURNED, CANCELLED, deposit bank account, receipt, replaced by,
reason, dates and actors of each change). New value POST_DATED in `cheque_status`; `issued_cheques` keeps one leaf per payment (a
voided PDC leaf is unlinked from the payment so a new issue can take another). Migrations 0046 (generated) and 0047 (custom: RLS,
grants, guards), with rollback scripts.

**Database guards:** a received cheque's customer is of the same company and in base currency; amount positive; status moves only
HELD -> DEPOSITED/RETURNED/CANCELLED, DEPOSITED -> HELD (receipt cancelled)/CLEARED/BOUNCED; DEPOSITED needs a receipt of the same
customer and amount on an active bank account, dated no earlier than the cheque date; CLEARED needs a POSTED receipt; BOUNCED needs
the receipt CANCELLED or REVERSED; a receipt is linked to at most one cheque. A POST_DATED leaf belongs to an APPROVED CHEQUE payment
dated after the issue date; a payment with a POST_DATED leaf is posted only on or after its date and is not cancelled or changed
while the leaf is live. The D-144 exception is limited to reversals of receipts whose cheque is being bounced. No DELETE grant.

**API (PROPOSED):** `/v1/cheques/received` (GET, POST), `/:id` (GET), `/:id/deposit`, `/clear`, `/bounce`, `/return`, `/cancel`;
`/v1/cheques/received/due`; `POST /v1/treasury/payments/:id/issue-cheque`, `/void-cheque`; `GET /v1/cheques/issued?postDated=true`.

**Web:** Finance 16.03 in http mode gains a received cheques panel (register, held total per customer, deposit, clear, bounce,
return, cancel, the due list); Finance 16.02 supplier payments gain "Issue post-dated cheque" and the cheque register shows
post-dated leaves. Module 04 stays demo data until T-19j.

**Acceptance criteria:**
1. A received cheque is recorded with a CHQR number; it changes nothing on the ledger, in AR aging or in the credit check.
2. Depositing before the cheque date, to a cash account or a fund, or twice is refused, also by the database; depositing on or after
   it creates one draft receipt that another person posts (Dr bank Cr AR once, RCPT number); cancelling that draft puts the cheque
   back to HELD.
3. A deposited cheque is cleared by hand or by matching its receipt on a statement; a cleared cheque cannot bounce.
4. Bouncing reverses the posted receipt once, reopens the invoices it settled and puts the customer on credit hold; it works when the
   deposit is matched, even after sign-off, while any other matched journal is still refused (D-144).
5. A held cheque is returned or cancelled with a reason and nothing posts.
6. An approved CHEQUE payment dated after today is issued as a PDC (leaf taken, nothing posted, items stay open); ordinary release
   before the date is refused; release on or after the date posts once and turns the leaf ISSUED; voiding the PDC leaf returns the
   payment to APPROVED and the next issue takes a new number.
7. The due list shows held cheques due within the window and post-dated issued cheques due.
8. Isolation (other company, other tenant), permissions and the rollback tests pass as for every table since T-09.

**Out of scope:** a PDC receivable or payable account on the ledger (needs the owner's accounting, BT-11); charging bounce fees to
customers; cheques received from anyone but customers; PDCs in payment runs; cheque images or scanning; foreign currency (T-19i);
alerts or a scheduler (B6); module 04 screens (T-19j).

## 28. T-19f as built (2026-12-17)

Built on branch `claude/eager-cerf-k8qrkr` with D-178 to D-187. Migrations 0046 (generated) and 0047 (custom: RLS, grants, guards)
with rollback scripts; not applied to any hosted database.

- **Domain** (`@artify/domain` `postDatedCheques.ts`): received cheque statuses and moves (`canMoveReceivedCheque`),
  `receivedChequeErrors`, `depositErrors`, `chequesDue` (window, overdue flag, by date) and `postDatedIssueErrors`.
- **Database:** RLS table 80 `received_cheques` (insert as HELD by the session user only; UPDATE only on the workflow columns; no
  DELETE grant); `cheque_status` gains POST_DATED and `issued_cheques` keeps at most one live (not VOID) leaf per payment. Guard
  `received_cheque_guard`: the customer is active, of the company and in its base currency; received no later than today; the
  cheque's details never change; final statuses stay final; only the moves of section 27; DEPOSITED needs a DRAFT receipt of the same
  customer and amount, dated from the cheque date to today, on an active BANK account whose GL account is the receipt's; CLEARED needs
  the receipt POSTED; BOUNCED, RETURNED and CANCELLED need a reason; a receipt belongs to one cheque. Deferred check
  `received_cheque_bounce_check`: a bounced cheque's receipt is cancelled or reversed. `bank_matched_reversal_guard` lets through
  only the reversal of a posted receipt whose cheque is BOUNCED (D-182). `treasury_cheque_guard` adds the POST_DATED leaf (an APPROVED
  CHEQUE payment of the same account and amount, not in a run, dated after today, cheque date = payment date; ISSUED only once the
  payment posts; VOID while the payment is APPROVED). New `treasury_post_dated_payment_guard`: a CHEQUE payment dated after today is
  not posted, and while a POST_DATED leaf is live the payment's supplier, account, method, amount and date stay fixed and it is not
  cancelled.
- **API:** `/v1/cheques/received` (GET with `heldByCustomer` and `depositAccounts`; POST), `/v1/cheques/received/due?days`,
  `/v1/cheques/received/:id` (GET; `/deposit`, `/clear`, `/bounce`, `/return`, `/cancel`); `POST /v1/payables/payments/:id/issue-cheque`
  and `/void-cheque`. The cheque register `GET /v1/cheques?status=POST_DATED` lists issued PDCs. Series CHQR (seeded), allocated at
  entry. Bouncing a cheque puts its customer on credit hold ("Cheque {number} bounced ({CHQR})") unless already held.
- **Web:** Finance 16.03 in http mode shows the received cheques register (`components/server/ServerReceivedChequesSection.tsx`):
  new cheque, held total per customer, the due list, deposit (to a chosen bank account), clear, bounce, return (with an optional
  replacement) and cancel, and whether the deposit has been matched on a statement. Finance 16.02 supplier payments gain "Pay by
  cheque", "Issue post-dated cheque" and "Void post-dated cheque", and show "post-dated {date}". Module 04 stays demo data until T-19j.

**Differences from the approved plan (recorded as built, Owner may change):**
1. **No automatic clearing on a statement match (D-180).** A matched cheque that cleared automatically could no longer bounce, which
   contradicts D-181/D-182 (a cheque may bounce after its deposit was matched). Clearing is always by hand; the register shows
   "credited on statement" once the receipt's bank line is matched, so the person clearing can see it.
2. **The bounce date is today.** The receipt reversal is dated today in its open period, as every receipt reversal; the bounce date
   is recorded as the day it is marked.
3. **The deferred bounce check also accepts a POSTED receipt whose journal already has its reversal**, because the ledger runs the
   deferred checks right after posting the reversal, before the receipt is marked REVERSED. The receipt is marked REVERSED in the
   same transaction.
4. **`GET /v1/cheques/received` also returns the active bank accounts to deposit to**, because an AR clerk holds no treasury view and
   cannot list bank accounts.
5. **Any CHEQUE payment dated after today is refused at release, also in a payment run** (the plan said runs are unchanged); run
   payments take the run's date, which is not in the future in practice.
6. **The issued PDC list is the existing cheque register filtered by status** (`GET /v1/cheques?status=POST_DATED`), and the routes
   sit under `/v1/payables/payments/:id`, where the other payment actions are, not `/v1/treasury/payments`.
7. **An approved payment's date already could not change** (existing T-19a guard), so a PDC's date is fixed from approval, not only
   from issue.


## 29. T-19g plan: bank facilities, guarantees and letters of credit (APPROVED 2026-12-17, built: section 30)

Assessed on 2026-12-17, `main` at `e554e82` (T-19f merged, PR #39). Blocked by BT-19 (recommendation: records only). The defaults
below would be recorded as D-188 to D-197, each "Owner may change", only once the owner approves this plan.

**What exists:** bank accounts with signatories and limits (T-19a); a cash position computed from the GL (T-19d); bank charges and
interest booked by hand as T-19d bank entries; supplier invoices, purchase orders and customers on the server. Module 04 (04.07.01.03)
shows facilities as browser demo data only (`BankFacilityRecord`: type, sanctioned limit, utilised, headroom, margin %, rate,
tenure, expiry, renewal status, collateral, DSCR covenant). There is **no loan, margin deposit, commission or contingent liability
account** in the demo chart, and none is assumed.

**Gap:** a server record of the credit lines the company holds with its banks, the guarantees and letters of credit drawn on them,
how much of each limit is used and what expires soon, with the same separation of duties as payments. No accounting for these
instruments is defined (BT-19), so the plan keeps them **off the ledger**.

**Proposed defaults (DECISION NEEDED, recommendation shown):**

| Id | Subject | Recommended default |
| --- | --- | --- |
| D-188 | Records only (BT-19) | Facilities, guarantees and LCs are registers: nothing posts to the ledger. Commissions, interest, margin deposits and loan drawdowns are booked by hand as T-19d bank entries (or not at all) until the owner defines their accounts. A guarantee claim or an LC payment is recorded, never posted |
| D-189 | Facilities | A facility belongs to one bank of the company: type (OVERDRAFT, GUARANTEE_LINE, LC_LINE, SHORT_TERM_LOAN, REVOLVING), the bank's reference, sanctioned limit, start and expiry dates, margin % and commission or interest rate as numbers, for information only, collateral note, optional linked bank account (overdrafts). Set up, changed and closed by a `bank.manage` holder; changing the limit or expiry is audited with a reason; a facility closes only with no live instrument on it |
| D-190 | Utilisation | Computed on request, never stored: for guarantee and LC lines, the sum of live instruments (approved, issued or opened and not yet released, expired, cancelled or closed) less LC drawings already settled; for an overdraft, the credit balance of its linked bank account's GL account (0 when in debit); for loans and revolving lines, an amount recorded by hand with a date ("as advised by the bank"), because no loan ledger exists. Headroom = limit − utilisation |
| D-191 | Guarantees | Bank guarantees **given** by the company (bid, performance, advance payment, retention, financial, other): facility, beneficiary name (optionally a customer of the master), purpose, amount, issue and expiry dates, optional claim expiry. Entered (DRAFT) by an `instrument.enter` holder, approved once within limit by an `instrument.approve` holder who is not the creator (`bank_guarantee` request; `/v1/approvals` refuses the type), then marked ISSUED with the bank's reference by someone who holds `instrument.enter`. Guarantees received from suppliers are out of scope |
| D-192 | Guarantee end | An issued guarantee is RELEASED (beneficiary returned it, with the date), EXPIRED (on or after the claim expiry, by hand; no scheduler) or CLAIMED (amount and date, never more than the guarantee; recorded only, D-188). Amount increases or extensions are an amendment: a new approval within limit on the new amount, and the old values are kept in the history |
| D-193 | Letters of credit | Import LCs opened by the company for a supplier (optionally a purchase order): facility, supplier, amount, latest shipment and expiry dates, Incoterm and port as text, tolerance % (0 by default). Same three steps as guarantees (DRAFT, approved within limit by someone else under `letter_of_credit`, OPENED with the bank's reference). OMR only (D-138); foreign LCs wait for T-19i |
| D-194 | LC drawings | Each presentation of documents is a drawing on an opened LC: date, amount, optional supplier invoice of the same supplier; drawings never exceed the LC amount plus tolerance; a drawing is ACCEPTED then SETTLED (recorded only: the supplier invoice is still paid by a supplier payment, and nothing stops a duplicate except a warning that the invoice is linked to a drawing). An LC is CLOSED when fully drawn and settled or by hand with a reason, EXPIRED after its expiry by hand, or CANCELLED before any drawing |
| D-195 | Approval limits | Approval of a guarantee, an LC or an amendment counts against the approver's approval limit (as payments) and is refused when the facility's headroom would go below zero; the facility limit itself is never exceeded by the database |
| D-196 | Roles | `facility.manage` finance_manager, cfo, admin; `instrument.enter` finance_manager, ap_clerk; `instrument.approve` finance_manager, cfo, admin, never for their own entry; CEO, COO and auditor view only |
| D-197 | Lists and numbering | `GET /v1/treasury/facilities/exposure` (utilisation and headroom per facility and bank) and `/v1/treasury/instruments/expiring?days` (default 30) are computed on request, no alerts (B6). Yearly series BG and LC, allocated at approval; facilities use a code chosen by the user. OMR only |

**Data model (PROPOSED):** RLS tables 81-85 `bank_facilities`, `facility_utilisation_notes` (insert-only, loans and revolving lines),
`bank_guarantees`, `letters_of_credit`, `lc_drawings`; amendments kept as audit history with their approval request. No DELETE grant.
Migrations 0048 (generated) and 0049 (custom: RLS, grants, guards), with rollback scripts.

**Database guards:** a facility's bank is of its company and its linked account (if any) is that bank's; a guarantee or LC is on an
active facility of the right type and company, with expiry after issue and amount positive; APPROVED needs an approved request of its
type by someone other than the creator, and ISSUED/OPENED needs the bank's reference; final statuses stay final; the sum of live
instruments on a facility never exceeds its limit (deferred check); drawings stay within the LC amount plus tolerance and only on an
OPENED LC; a facility closes only with nothing live on it.

**API (PROPOSED):** `/v1/treasury/facilities` (GET, POST; `/:id` GET, PATCH; `/close`; `/utilisation` POST for loans), `/v1/treasury/facilities/exposure`;
`/v1/treasury/guarantees` (GET, POST; `/:id` GET; `/submit`, `/approve`, `/reject`, `/issue`, `/amend`, `/release`, `/expire`, `/claim`, `/cancel`);
`/v1/treasury/letters-of-credit` (same steps plus `/drawings`, `/drawings/:id/settle`, `/close`); `/v1/treasury/instruments/expiring`.

**Web:** Finance 16.02 in http mode gains a facilities panel (limits, utilisation, headroom, expiring instruments) with guarantee and
LC registers and their actions. Module 04 (04.07.01.03) stays demo data until T-19j.

**Acceptance criteria:**
1. A facility is set up with a limit and dates; its exposure shows utilisation and headroom computed as D-190; nothing posts.
2. A guarantee or LC is entered, approved within limit by someone else and issued or opened with the bank's reference; approval
   beyond the approver's limit or the facility's headroom is refused, also by the database.
3. Release, expiry, claim, amendment and cancellation follow D-192 and D-194, with final statuses kept final and history kept.
4. Drawings never exceed the LC amount plus tolerance; settling them changes nothing on the ledger.
5. A facility with a live instrument cannot close.
6. The expiring list shows instruments due within the window.
7. Isolation (other company, other tenant), permissions and the rollback tests pass as for every table since T-09.

**Out of scope:** any posting for these instruments (needs the owner's accounting, BT-19); guarantees received; export LCs, standby
LCs and back-to-back LCs; foreign currency (T-19i); loan schedules and interest accrual; covenant tracking (DSCR) beyond a note;
alerts or a scheduler (B6); module 04 screens (T-19j).

## 30. T-19g as built (2026-12-17)

Built on branch `claude/eager-cerf-k8qrkr` with D-188 to D-197. Migrations 0048 (generated) and 0049 (custom: RLS, grants, guards)
with rollback scripts; not applied to any hosted database. Nothing in T-19g posts to the ledger (D-188).

- **Domain** (`@artify/domain` `facilities.ts`): facility and instrument types and statuses, `canMoveInstrument`, `lcCeiling`
  (amount plus tolerance), `instrumentUtilisation`, `facilityExposure` (utilised, headroom, live), `facilityErrors`,
  `instrumentErrors`, `headroomErrors`, `drawingErrors`, `effectiveExpiry` and `expiringWithin`. `TREASURY_ACTIONS` gains
  `facility.manage`, `instrument.enter` and `instrument.approve` with the roles of D-196.
- **Database:** RLS tables 81-84 `bank_facilities`, `facility_utilisation_notes` (insert-only), `bank_instruments` (guarantees and
  LCs) and `lc_drawings`; UPDATE only on the workflow columns, no DELETE grant. Guards `bank_facility_guard` (bank of the company,
  base currency, an overdraft's account is an active BANK account of that bank, a reason for a change of limit, expiry or status,
  closing only with nothing open), `facility_utilisation_note_guard` (loans and revolving lines only), `bank_instrument_guard`
  (drafts on an active facility of the right type; number only at approval, bank reference only at issue; APPROVED only with an
  approved request of its type decided by someone other than the creator; amount and expiry change only by applying an approved
  amendment; final statuses stay final; claims within the amount; never deleted) and `lc_drawing_guard` (only on an opened LC,
  within the ceiling, an invoice of the same supplier). Deferred check `bank_facility_limit_check`: live instruments never use more
  than the facility's limit. `bank_facility_utilisation(uuid)` computes it for the guards; an overdraft reuses
  `petty_cash_gl_balance`.
- **API** (`treasury/facilities.ts`, `routes/facilities.ts`): the routes of section 29, plus `/amendment/approve`, `/reject` and
  `/cancel` for a pending amendment and `/drawings/:drawingId/cancel`. Series BG and LC (seeded), allocated at approval in the year of
  approval. `bank_guarantee` and `letter_of_credit` are reserved: `/v1/approvals` refuses them.
- **Web:** Finance 16.02 in http mode shows `FacilitiesPanel` (`components/server/ServerFacilities.tsx`): facilities with limit,
  utilisation and headroom, the expiring list (30 days), the guarantee and LC registers with their actions, drawings, and dialogs to
  record a facility, a guarantee or an LC. Module 04 stays demo data until T-19j.

**Differences from the approved plan (recorded as built, Owner may change):**
1. **One table for guarantees and LCs** (`bank_instruments`, with kind-specific columns and a check), so four tables (81-84), not
   five. Their numbering, approval types and routes stay separate.
2. **A pending amendment is stored on the instrument** (`amend_*` columns) with its own approval request of the instrument's type; it
   is approved or rejected by someone other than the requester, or withdrawn. When an approved amendment moves the expiry past the
   claim expiry, the claim expiry moves with it. The old values stay in the audit log.
3. **An opened LC is stored as ISSUED**; the web shows it as "Opened".
4. **Facilities are managed by `facility.manage`** (D-196), not `bank.manage` as D-189 said.
5. **No warning in supplier payments for an invoice linked to an LC drawing** (D-194); the link is shown on the drawing only.
6. **An LC uses its ceiling** (amount plus tolerance) less settled drawings, so the tolerance is reserved on the facility.
7. **Approval is refused when the facility has expired.** A claim and the cancellation of an opened LC (no drawings yet) need
   `instrument.approve`. An LC with drawings is closed, not cancelled, and closes without being fully drawn only with a reason.


## 31. T-19h plan: 13-week cash-flow forecast (APPROVED 2026-12-17, built: section 32)

Assessed on 2026-12-17, `main` at `896ffd0` (T-19g merged, PR #40). Blocked by BT-20 (recommendation in section 12: 13 weeks from
the last reconciled balances, due dates as they are). The defaults below would be recorded as D-198 to D-207, each "Owner may
change", only once the owner approves this plan.

**What exists:** the cash position (T-19d, `GET /v1/treasury/position`: book balance per BANK and CASH account, last statement, last
signed reconciliation, approved but unreleased payments and transfers); AP open items with due dates, the hold flag and the payment
proposal (T-17g); AR open items with due dates and their aging (T-18c); supplier payments and payment runs approved but not
released, including post-dated cheque payments (T-19a, T-19c, T-19f); received cheques HELD until deposited (T-19f); transfers
between own accounts (T-19d). Module 04 (04.07.01.01) shows a 13-week forecast as browser demo data only (`CashFlowForecastItem`,
with POS sales, interest, payroll, rent, tax and loan lines that have no source on the server). There is no payroll, no VAT
return, no loan schedule and no budget on the server, and none is assumed.

**Gap:** a forecast computed from server data, week by week, that a treasurer can trust: each figure traceable to the documents
behind it, nothing invented, and what is left out stated on the screen.

**Proposed defaults (DECISION NEEDED, recommendation shown):**

| Id | Subject | Recommended default |
| --- | --- | --- |
| D-198 | Computed only (BT-20) | The forecast is computed on request from server data and never stored: no table, no migration, no scenarios, no manual lines. Asking twice on the same day with the same data gives the same answer |
| D-199 | Horizon and weeks | 13 weeks by default (1 to 13 allowed). Week 1 runs from the as-at date (today by default, never in the past) to the following Sunday; later weeks run Monday to Sunday. Dates are in the company's calendar (UTC dates as everywhere in the API) |
| D-200 | Opening balance | The book (GL) balance of every active BANK and CASH account at the as-at date, as the cash position computes it. **This differs from the BT-20 recommendation** (last reconciled balance): starting from a reconciliation would drop everything posted since. The last reconciled balance and date of each account are shown beside it, and an account never reconciled is flagged |
| D-201 | Outflows: payables | Open AP items in the base currency, outstanding amount (amount − settled), by due date. Overdue items fall in week 1 (conservative). Items on hold are left out and shown as a separate total. An item already in an approved but unreleased payment or run is counted once, by that payment's date, not by its due date |
| D-202 | Outflows: approved payments | Supplier payments and payment-run payments APPROVED but not released, by payment date (a past date falls in week 1), post-dated cheque payments included at their cheque date. Drafts and submitted payments are not counted (they may never be approved); their total is shown as a note |
| D-203 | Inflows: receivables | Open AR items in the base currency, outstanding amount, by due date, with **no collection delay** (BT-20: due dates as they are). Overdue receivables are **not** assumed to arrive: they are left out of the weekly inflows and shown as a separate "overdue, timing unknown" total (conservative). Unapplied customer credits are not counted |
| D-204 | Inflows: post-dated cheques | HELD received cheques by cheque date (a past date falls in week 1). To avoid counting a customer twice, a held cheque takes the place of that customer's open AR items for the same amount, earliest due first; any excess of the cheques over the items is still counted. DEPOSITED cheques are already in the opening balance once their receipt posts; a deposited cheque whose receipt is still a draft is counted in week 1 |
| D-205 | Left out, and said so | Uninvoiced sales and purchase orders, recurring journals, payroll, VAT returns, loan and interest repayments, facility drawdowns (records only, D-188), guarantee claims, bank entries not yet posted, and items in a foreign currency (until T-19i). Transfers between own accounts net to zero and are not shown. The response lists each exclusion with its total where one exists (held invoices, foreign items per currency, draft payments, overdue receivables) |
| D-206 | Warnings | A week whose projected closing balance is below zero is flagged. No minimum balance or other threshold is invented; the owner can set one later. No alerts or scheduler (B6) |
| D-207 | Access and screens | `GET /v1/treasury/forecast?asOf&weeks`, read only, with the treasury `view` action (finance_manager, ap_clerk, cfo, ceo, coo, auditor and the others that hold it today). Each week lists the documents behind each figure (number, party, date, amount) so every figure can be traced. Web: Finance 16.02 in http mode gains a forecast panel beside the cash position (weekly table, totals, warnings, exclusions, drill-down per week). Module 04 (04.07.01.01) stays demo data until T-19j |

**Data model:** none. No new table, no migration, no RLS change. The forecast reads tables that already have RLS (56-80) through
`withRls`, so another company's or tenant's data never enters it.

**Domain (PROPOSED):** `@artify/domain` `cashForecast.ts`: `forecastWeeks(asOf, weeks)`, `bucketByWeek`, `applyHeldCheques`
(the replacement rule of D-204) and `buildForecast(input)`, pure functions over decimal strings with the base currency's scale,
tested without a database.

**API (PROPOSED):** service `treasury/forecast.ts` gathers the inputs (cash position, AP and AR open items, approved payments,
held and deposited cheques) and calls `buildForecast`; route `GET /v1/treasury/forecast` in `routes/treasury.ts` (or its own file),
with the OpenAPI schema. Nothing is written, so no audit row and no idempotency key.

**Acceptance criteria:**
1. With no open items or payments the forecast is the opening balance carried through 13 flat weeks.
2. The opening balance equals the cash position's book total on the same date.
3. AP items fall in the week of their due date, overdue ones in week 1; held items are left out and totalled; an item in an approved
   payment is counted once, by the payment date.
4. AR items fall in the week of their due date; overdue ones are left out and totalled; a held cheque replaces the same customer's
   items as D-204, never counting cash twice.
5. Approved payments (including post-dated cheques) are counted by date; drafts are not.
6. Foreign-currency items are left out and totalled per currency; a negative closing week is flagged.
7. Every weekly figure equals the sum of the documents listed under it.
8. Another company or tenant sees none of it; a user without treasury `view` gets 403. The forecast changes nothing in the database.

**Out of scope:** stored or named scenarios and manual forecast lines (they would need a table and the owner's rules on who may
enter them); collection or payment delay assumptions other than zero; payroll (Wave 8) and project schedules (Wave 6); VAT and
loan schedules; foreign currency (T-19i); module 04 screens (T-19j).

## 32. T-19h as built (2026-12-17)

Approved by the owner on 2026-12-17 ("Approve T-19h plan") with the defaults D-198 to D-207 as proposed in section 31. No table,
no migration and no RLS change.

- **Domain:** `@artify/domain` `cashForecast.ts`: `forecastWeeks`, `weekIndex` (a past date falls in week 1, a date after the horizon
  is totalled as "after the horizon"), `applyHeldCheques` (D-204) and `buildForecast`, pure functions over decimal strings at the base
  currency's scale. Foreign-currency items are totalled per currency at three decimals and never converted.
- **API:** `apps/api/src/treasury/forecast.ts` (`cashForecast`) gathers the inputs through `withRls` and calls `buildForecast`; route
  `GET /v1/treasury/forecast?asOf&weeks` in `routes/bankTransfers.ts` beside the cash position, treasury `view`, `weeks` 1 to 13
  (default 13). An `asOf` in the past is moved to today (D-199). Nothing is written: no audit row, no idempotency key.
- **As built, beyond the plan:** an unposted supplier payment has no PAY number yet, so its forecast document is labelled by its
  reference ("Payment <reference>", or "Payment (no number yet)"). An AP item partly taken by an approved, unreleased payment is
  split: the part in the payment is counted by the payment date, the rest by the item's due date. Credit notes in an approved payment
  reduce it, as they do at release.
- **Web:** `CashForecastPanel` (`src/modules/procurement/components/server/ServerCashForecast.tsx`) on Finance 16.02 in http mode,
  after the cash position: totals, a weekly table (4, 8 or 13 weeks) with negative weeks in red and a warning, the documents behind
  each week, what is left out with its totals, and accounts never reconciled. Module 04 (04.07.01.01) stays demo data until T-19j.
- **Tests:** domain `cashForecast.test.ts` (weeks, buckets, the cheque rule, exclusions, documents summing to the weekly figures) and
  API `cashForecast.test.ts` (flat weeks equal the position, the AP item by due date, a draft payment totalled and the approved payment
  counted by date without its item, a held cheque replacing the customer's items, 403 without treasury `view`, another company sees
  nothing, nothing written); web test in `src/test/procurementRepository.test.tsx`.

## 33. T-19i plan: realised exchange differences on foreign payments and receipts (APPROVED 2026-12-17, built: section 34)

Assessed on 2026-12-17, `main` at `532b6b8` (T-19h merged, PR #41). Blocked by BT-13 (recommendation in section 12: posting-date rate,
finance FX gain/loss account, lift D-82 and D-127 once approved). The defaults below would be recorded as D-208 to D-217, each "Owner
may change", only once the owner approves this plan.

**What exists:** foreign-currency suppliers and customers with one AP or AR control account per currency (demo 2012 USD and 1021 USD),
invoices posted at the posting-date rate with the base amount stored on the open item (`ap_open_items.base_amount`,
`ar_open_items.base_amount`), `exchange_rates` by company, currency and date, the FX gain/loss account in the finance settings, the
period-end FXR revaluation of foreign AP and AR accounts, and the payment and receipt posting rules `TR-PAY-1` and `O2C-RCPT-1` in the
base currency only. Today a supplier kept in a foreign currency cannot be paid (D-138) and a foreign-currency customer's receipt is
refused, by the database too (D-127), so foreign open items can only be closed by reversing the invoice.

**Gap:** a foreign supplier invoice or customer invoice cannot be settled by cash. The realised exchange difference between the
booked base amount and the base amount actually paid or received has no rule yet.

**Proposed defaults (DECISION NEEDED, recommendation shown):**

| Id | Subject | Recommended default |
| --- | --- | --- |
| D-208 | Scope (BT-13) | Only two flows are lifted: a payment to a supplier kept in a foreign currency, and a receipt from a customer kept in a foreign currency, both through a **base-currency** bank or cash account. This lifts the supplier-currency refusal of D-138 and the receipt refusal of D-127. The rest of D-138 (bank accounts, transfers, petty cash, facilities and charges stay in the base currency) and D-82 (returns and credit notes on foreign orders) stay |
| D-209 | Rate and date | The rate in force on the payment or receipt date (the latest rate on or before it, as T-17f and T-18h), looked up when the draft is entered, stored on it and used for approval, release and posting; looked up again only while the draft is edited. Refused when the company has no rate for the currency on or before the date. A foreign payment dated after today is refused (no post-dated foreign cheques), as is a foreign payment by method CASH unless the cash account is in the base currency (always, by D-208) |
| D-210 | Bank leg and limits | The bank or cash leg is the foreign amount times the stored rate, in the base currency and the base currency's decimals. Approval limits, the signatory limit and the credit checks are decided on that base amount (BT-5). The payment and receipt screens show the foreign amount, the rate and the base leg |
| D-211 | Carrying amount and realised difference (rule `TR-FX-1`) | Each settled portion of an open item releases a base carrying amount fixed at release: the item's booked base amount times the portion over the item amount, rounded in the base currency, the last portion taking what is left so that the carrying amounts of an item add up to its base amount exactly. It is stored per allocation. The payment posts Dr the foreign AP control account (foreign amount, carrying base), Cr the bank account for the base leg, and the difference to the finance FX gain/loss account (loss when the base leg is more than the carrying amount, gain when less); a receipt is the mirror. Voucher type PAYMENT or RECEIPT, numbers PAY and RCPT as today. Refused until the FX gain/loss account is set |
| D-212 | Receipts are fully allocated | A foreign-currency receipt must be allocated in full to open items of that customer and currency when it is entered; no unapplied foreign credit is kept and an allocation above an item's outstanding is refused (a foreign customer credit would need its own carrying rule). Allocation by hand or oldest first, as D-101 |
| D-213 | Reversal | Reversing a foreign payment or receipt mirrors its journal at the original rates and carrying amounts (no new rate and no new difference), reopens the items and removes its allocation base amounts with it; reversal rules (D-134, D-179, matched statement lines) are unchanged |
| D-214 | Still refused or left out | Foreign credit notes, returns and debit notes (D-82), dunning and statements for foreign customers (D-127), post-dated cheques received or issued in a foreign currency, payment runs and payment files with foreign suppliers (a foreign payment is entered one at a time), foreign-currency bank, cash and petty cash accounts, transfers and facilities. The 13-week forecast keeps foreign items out and totalled per currency (D-205); the aging reports keep showing booked base amounts |
| D-215 | Revaluation | The period-end FXR revaluation is unchanged (unrealised, reversed in the next period, D-128). A realised difference is always measured against the booked base amount, never a revalued one, and a settled item leaves nothing for FXR to revalue, so no difference is counted twice |
| D-216 | Database guards | Allocation base amounts are non-negative and, for a fully settled item, add up to its booked base amount (trigger); the rate is positive; a payment or receipt in a foreign currency has the item's currency on every line; the control-account guards of migrations 0013 and 0025 keep their meaning (a foreign payment line carries its foreign amount, so it is not a base-only line in the sense of D-83); `settled_amount` triggers are unchanged |
| D-217 | Roles, numbers and screens | No new role or number series: the actions of T-19a and T-18c apply, SoD unchanged (creator, approver and releaser of a payment are three people; a receipt's poster is not its creator). Web: Finance 16.02 and 16.03 in http mode show the currency, the rate and the realised difference on the payment and receipt dialogs and lists; module 04 stays demo data until T-19j |

**Data model (PROPOSED, migrations 0050 and 0051, no new table):** `supplier_payments` and `customer_receipts` gain `exchange_rate`
(default 1) and `base_amount`; `payment_allocations` and `receipt_allocations` gain `base_amount` (the carrying amount released);
checks, the triggers of D-216 and the RLS and grants already on those tables (60, 45-46) are kept. The exact columns are fixed at
build and listed in the as-built section.

**Domain (PROPOSED):** `@artify/domain` `fxSettlement.ts`: `carryingBase` (the proportional split with the last-portion remainder),
`realisedDifference`, `foreignPaymentPostingLines` and `foreignReceiptPostingLines` (rule `TR-FX-1`), pure functions over decimal
strings, tested without a database.

**API (PROPOSED):** the payment and receipt services in `treasury/payments.ts` and `o2c/receipts.ts` look up the rate and compute the
bank leg at entry, check the limits on the base amount, store the carrying amounts at release and post through `postSystemJournal`;
the refusals of D-138 and D-127 are narrowed to what D-214 keeps; OpenAPI and DTOs carry `currency`, `exchangeRate`, `baseAmount` and
the realised difference.

**Acceptance criteria:**
1. A USD payment to a USD supplier from the OMR bank account posts Dr 2012 (USD amount, carrying base), Cr the bank (USD amount times
   the payment-date rate in OMR), and the difference to the FX gain/loss account, each voucher balanced in the base currency.
2. Paying an item in two parts releases carrying amounts that add up to the item's booked base amount exactly; the AP control account
   in that currency is zero in both currencies once the item is settled.
3. A foreign receipt mirrors this on 1021; a receipt that leaves part of the amount unallocated, or allocates more than an item's
   outstanding, is refused.
4. The approval, the signatory limit and the credit checks use the base amount at the stored rate; a draft re-reads the rate only when
   its date changes.
5. No rate on or before the date, a payment date after today, a missing FX gain/loss account, a foreign credit note, a foreign payment
   inside a payment run and a foreign-currency bank account are each refused with the reason.
6. Reversing a posted foreign payment or receipt restores the open items and balances in both currencies, with no new difference.
7. A settled foreign item is not revalued by the next FXR; an open one still is, and its realised difference at settlement is measured
   against the booked base amount.
8. The database refuses allocation base amounts that do not add up for a settled item, a rate of zero or below, and a line in another
   currency than its item, even if the API is bypassed.
9. Another company or tenant sees none of it; users without the actions get 403; every posting writes its audit row in the same
   transaction and replays with an idempotency key.

**Out of scope:** foreign-currency bank and cash accounts, which need a carrying method for the account's own balance (average cost or
first in, first out) and the owner's rule for realised differences on cash held; payments across currencies (a USD supplier paid from
a EUR account); foreign credit notes, returns, dunning and statements; foreign payment runs and files; converting foreign items in the
forecast; module 04 screens (T-19j).

## 34. T-19i as built (2026-12-17)

Approved by the owner on 2026-12-17 ("Yes" to the plan as written) with the defaults D-208 to D-217 of section 33. Migrations 0050
(columns and checks) and 0051 (guards, grants) are written and tested on the embedded database; they are **not applied to any hosted
database**. Where the build differs from the plan above, the build is what holds:

- **`amount` stays the bank leg.** `supplier_payments.amount` and `customer_receipts.amount` are in the base currency, so approval,
  signing limits, the cash position, the forecast, statements and cheques are unchanged. The foreign side is in new columns:
  `foreign_currency`, `foreign_amount`, `exchange_rate` (default 1; no `base_amount` column on the document). The database checks
  that the supplier or customer is kept in that currency, that the amount is the foreign amount at the rate within half a unit of
  the last decimal, that the rate is positive, and that the foreign columns, amount and date never change after entry. A foreign
  document dated after today is refused and its date cannot be edited (cancel and enter again).
- **Allocation amounts stay in the item's currency**; the carrying amount released is the new nullable `base_amount` on
  `payment_allocations` and `receipt_allocations` (null means equal to `amount`, so no backfill; read as `coalesce(base_amount,
  amount)`). A payment line's `base_amount` is set once, at release, before the payment goes POSTED; a receipt allocation's is set when
  it is inserted. A closed item's allocations in force must sum to its booked `base_amount` (triggers on `ap_open_items` and
  `ar_open_items`). `settled_amount` stays in the item's currency; what is still carried in base is `base_amount` less the allocation
  base amounts (`apSettledBase`, `arSettledBase`), now used by the credit exposure, the reconciliations and both aging reports; the
  open-item DTOs carry `settledBase` and `outstandingBase`.
- **Carrying and posting.** `carryingBase` (`@artify/domain` `fxSettlement.ts`): the booked base times portion over item amount,
  rounded, the last portion taking the remainder. Rule `TR-FX-1`: payment Dr the AP control account in the currency (foreign amount,
  carrying base), Cr the base bank leg, the difference to the finance FX gain/loss account; the receipt is the mirror. A new optional
  `baseAmount` on `JournalLineInput` fixes the base value of a foreign line, so the control account clears exactly, and reversals
  carry it back. The FX account must be set in the finance settings.
- **Receipts.** A foreign receipt stores its allocation plan (`planned_allocations`, oldest first or chosen items), checks at entry
  that the plan covers the whole face amount, resolves it again when posted and allocates in full in the same transaction (a deferred
  trigger refuses a posted foreign receipt that is not allocated in full); `allocated_amount` is in the foreign currency, and
  `receipt allocate` is refused for it. A foreign receipt is dated today or before.
- **Narrowed refusals.** D-138 now refuses only a foreign supplier in a payment run, paid in cash or dated after today; D-127 now
  refuses credit notes, dunning, statements and received cheques for foreign customers. D-82, foreign bank, cash and petty cash
  accounts, transfers, facilities and the forecast conversion are unchanged. A foreign TRANSFER needs a verified supplier bank
  account in the foreign currency (D-153); a CHEQUE is drawn on the base account for the bank leg.
- **Web.** Finance 16.02 shows the foreign amount, the bank leg and the rate on a foreign payment; Finance 16.03 does the same on a
  receipt, and the new-receipt dialog is in the customer's currency. No new inputs.
- **Tests.** `packages/domain/src/fxSettlement.test.ts` (8), `apps/api/src/fxSettlement.test.ts` (11, including two-part payments
  with a loss and a gain, reversal, the refusals and the database guards) and a web test; the older D-127 test no longer expects a
  refused receipt.

## 35. T-19j: module 04 on the API (APPROVED 2026-12-17, "go ahead"; built, no migration)

Web only. With `VITE_DATA_SOURCE=http` the Banking & Treasury module (04) shows the server panels built in T-19a to T-19i; in demo
mode it is unchanged. The server decides every action; nothing is written to `localStorage` in http mode.

| Id | Decision | Default applied |
| --- | --- | --- |
| D-218 | Screens per area | 04.01 bank and cash accounts (read only list with masked numbers and signatories); 04.02 cash position; 04.03 supplier payments, runs, transfers, forecast, facilities, aging and proposal (the Finance 16.02 panel); 04.04 receivables (the Finance 16.03 panel); 04.05 statements, reconciliation and bank entries; 04.06 petty cash; 04.07 forecast, transfers and facilities. **Owner may change.** |
| D-219 | Demo views in http mode | The browser demo views, the persona and SoD bar and the demo approval badge are not shown, so no figure comes from demo data; the module landing page lists the seven areas. **Owner may change.** |
| D-220 | Not built | Creating or editing banks, accounts, signatories and limits from the screen (no web form yet; the API routes exist) and demo-only content (WPS, mandates, MT940 simulation). **Owner may change.** |
| D-221 | Reuse | The panels are the ones Finance uses; one implementation per screen. **Owner may change.** |
