# 07 — Financial Integrity Audit

Audit date: 2026-12-14. Scope: the Finance module (`src/modules/finance`), the Phase B API (`apps/api`, `packages/domain`), and the money-handling rules every other module relies on.

## 1. Method

1. Read the Finance store logic (`financeStore.tsx`: `addJournalEntry` line 140, `postJournalEntry` 156, `postSupplierInvoiceToGL` 227, `runDepreciationPosting` 347, `lockFiscalPeriod` 415) and the repository seam.
2. Ran six behavioural probes against the **unmodified** store in a jsdom test harness (a temporary probe file, removed afterwards; no repository file was changed). Each probe states the input, the expected behaviour of a real ledger and the observed result (command C-11, report 15).
3. Ran the existing finance tests (`financePosting`, `financialStatements`, `financeRepository`) and the API/domain suites, which cover the controls that do exist.

No production data exists; all figures are fictional seed values.

## 2. Control assessment

| # | Control required by the brief | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Debit = credit enforced when a journal is saved/posted | **Fails** | Probe P1: Dr 1,000.000 / Cr 400.000 voucher accepted and posted; trial balance out of sync by 600.000 |
| 2 | Posting blocked in closed/locked periods | **Fails** | Probe P2: posting into a HARD_CLOSED 2026-01 period accepted (+500) |
| 3 | Period locking changes behaviour | Partial | `lockFiscalPeriod` only flips period flags; nothing reads them when posting |
| 4 | Parent/summary accounts roll up from children | **Fails** | Probe P3: leaf 1011 +700 left parent 1010 unchanged |
| 5 | Base-currency amount derived from rate | **Fails** | Probe P4: caller-supplied base amount 99,999 used where rate × amount = 38.5 |
| 6 | Negative / zero-value lines rejected | **Fails** | Probe P5: negative debit and credit lines accepted |
| 7 | Reversal instead of edit/delete | **Missing** | Probe P6: the store exposes 15 actions; none reverses a posted voucher |
| 8 | Sequential, gapless document numbers | Partial | API `allocateNumber` is gapless and rolls back with the transaction (tested); the web store uses client-side counters |
| 9 | Audit trail of who posted what and when | Partial | API: append-only `audit_log` with DB triggers, written in the same transaction (tested). Finance web store: no audit trail |
| 10 | Segregation of duties (maker ≠ checker) | Partial | `packages/domain` `decideApproval` enforces it and is unit-tested; Finance does not call it |
| 11 | Financial statements computed from the ledger | **Implemented** | `financialStatements.test.ts`: seed trial balance balances; statements derive from ledger lines |
| 12 | Single posting under React StrictMode | **Implemented** | `financePosting.test.tsx`, `pureUpdaters.test.ts` (fixed in plan A-phase) |
| 13 | Exact decimal arithmetic for money | Partial | API/domain use decimal strings and `compareDecimal` (tested); the web app uses JavaScript numbers with rounding at display |
| 14 | Money display: OMR 3 decimals | **Implemented** | `money.ts`, enforced by `moneyFormatting.test.ts` |
| 15 | Multi-currency revaluation | Not verified | Rate table exists (`updateCurrencyRate`); no revaluation posting found |
| 16 | VAT calculation and return | Not verified | VAT fields appear in AP/AR/reporting views; no test asserts a VAT amount, the 5% Oman rate, or a return total |
| 17 | AP/AR sub-ledger ↔ GL reconciliation | Not verified | `postSupplierInvoiceToGL` exists; no test proves sub-ledger equals control account |
| 18 | Bank reconciliation | Not verified | UI present; no test of matching or difference |
| 19 | Depreciation posting | Partial | `runDepreciationPosting` posts through the store; correctness and idempotency per period not tested |
| 20 | Year-end close | Partial | Close entries are built from computed totals (lines ~502–504); no guard against re-running or against unposted vouchers |
| 21 | Intercompany eliminations | Not verified | UI present; no consolidation logic tested |

**Counts (21 controls):** Implemented 3 (#11, #12, #14); Partial 7 (#3, #8, #9, #10, #13, #19, #20); Fails 5 (#1, #2, #4, #5, #6); Missing 1 (#7); Not verified 5 (#15, #16, #17, #18, #21). Total 3 + 7 + 5 + 1 + 5 = 21.

## 3. Probe results (verbatim summary)

| Probe | Input | Expected | Observed |
| --- | --- | --- | --- |
| P1 | Journal Dr 1,000.000 / Cr 400.000, then post | Rejected: not balanced | Saved and posted; trial balance difference 600.000 |
| P2 | Post a voucher dated in a HARD_CLOSED period | Rejected: period closed | Posted; account balance +500 |
| P3 | Post +700 to leaf account 1011 | Parent 1010 shows +700 | Parent unchanged |
| P4 | Line in foreign currency with rate giving 38.5 base, caller passes 99,999 | Base derived = 38.5 | 99,999 used |
| P5 | Line with negative debit / credit | Rejected | Accepted |
| P6 | List store actions for a reversal | A reverse/void action | 15 actions, none reverses |

Why this passed CI: tests assert the happy path and the seed balances; none posts an invalid entry, so the defects were never exercised (F-004, F-005).

## 4. What is sound

- The seed ledger balances and the statements are computed rather than typed (tested).
- State updaters are pure; a voucher posts once even under StrictMode (tested).
- The API foundation has the right shape: money as decimal strings, `numeric(18,3)`, audit rows in the same transaction, append-only trigger, gapless numbering with rollback, idempotency keys, approval/SoD policy library (44 API + 10 domain tests pass, including on PostgreSQL 16 in CI).

## 5. Risk statement

If the current Finance store were used for real books, an unbalanced entry, a posting into a closed period, an inconsistent base amount or a negative line would be silently accepted and stored only in the browser. The module is a demonstration of screens, not a ledger. This is why F-004 and F-005 are P0/P1 and why roadmap tasks T-02 (validation in the current store), T-16 (ledger on the database) and T-27 (VAT, AP, AR, bank and FX tests) come before any other module is integrated.

## 6. Tests the audit recommends (not written, audit-only)

Balanced-entry rejection; closed-period rejection; reversal creates an equal-and-opposite voucher and leaves the original; base amount derived and rounded to currency scale; roll-up equals sum of children; sub-ledger equals control account; VAT 5% on a taxable and a zero-rated line; depreciation run twice posts once; year-end close is idempotent.
