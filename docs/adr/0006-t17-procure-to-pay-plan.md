# ADR 0006: T-17 Wave 2, Procure-to-Pay on the database (assessment and plan)

Status: **T-17a APPROVED and built (2026-12-15)** with the recommendations of section 11 as changeable defaults D-40 to D-55
(owner decisions register); where a recommendation left a value open, the most conservative one was taken (zero tolerances, a new
fictional GR/IR account 2015). T-17b (the web screens on the API in http mode, default D-54) is built and merged. T-17c (purchase requisitions, their approval and
conversion into a draft PO; defaults D-56 to D-59, section 14) is built and merged. T-17d (purchase returns, supplier credit notes and our
debit notes; defaults D-60 to D-67, section 15) is built and merged. T-17e (service lines, receipt inspection, closing orders; defaults
D-68 to D-75, section 16) is built and merged. T-17f (foreign-currency orders and invoices, FX differences, AP accounts per currency;
defaults D-76 to D-84, section 17) and T-17g (AP aging and the read-only payment proposal; defaults D-85 to D-88,
section 18) are built. Migrations 0012 to 0021 exist in the repository and have not been
applied to any hosted database; no production setting was touched and real sign-in stays dormant. The assessment below is as
inspected on 2026-12-15, `main` at `3a738dc`.

Scope: module 05 Procurement, module 16 Accounts Payable (16.02) and the goods-receipt part of module 07 (07.03.01.02,
07.04.01.01). Evidence levels follow [governance/00](../governance/00-governance-overview-and-conventions.md):
**VERIFIED** (read in code or tests at `3a738dc`), **INFERRED** (concluded from verified facts, to be confirmed), **PROPOSED**
(a recommendation, not a requirement) and **DECISION NEEDED** (owner questions P-1 to P-16 in section 11; on approval they
become entries in the [decisions register](../governance/09-owner-decisions-register.md), as Q-1 to Q-12 of
[ADR 0005](0005-t16-finance-on-the-database-plan.md) became D-27 to D-39).

No accounting or business policy is invented here. Where a rule is needed and no source states it, the rule is PROPOSED and
the question is listed in section 11. Figures in the web demo (5% tolerance, the 50,000 approval tier, a USD rate of 0.385) are
demo values, not policies.

## 1. The P2P lifecycle (requirement 1)

| # | Stage | Hierarchy transactions (VERIFIED, [02a](../governance/02a-module-hierarchy-level-4.md)) | Web demo today (VERIFIED) | Server today (VERIFIED) | Proposed |
| --- | --- | --- | --- | --- | --- |
| 0 | Supplier master | 05.09.01.x | 5 suppliers in `procurement/data/initialData.ts`; no duplicate check | none | T-17a: minimal master (P-7) |
| 1 | Purchase requisition | 05.02.01.x | `createRequisition`, `submitRequisition` | none | T-17b |
| 2 | Requisition approval | 05.02.01.x | `approveRequisition(id, approverName)`: any name, no rule | `approval_requests` (generic) | T-17b, through `approval_requests` |
| 3 | RFQ, quotation, award | 05.03, 05.04 | full demo screens | none | not in Wave 2 slices (section 9) |
| 4 | Purchase order | 05.05.01.x | `convertPrToPo`, `createPurchaseOrder` | `number_series` PO seeded | T-17a |
| 5 | PO approval and issue | 05.05.01.x | `approvePurchaseOrder(id, approverName)`, `issuePoToVendor`; tier by `grandTotal > 50000` | `decideApproval`, `approval_requests` | T-17a |
| 6 | Goods / service receipt | 05.06.01.01-02, 07.03.01.02 | `createGoodsReceipt` updates PO received quantities | `number_series` GRN seeded | T-17a goods, T-17e services |
| 7 | Receipt inspection | 05.06.01.03 | `inspectGrnLine`, `recordInspection` | none | T-17e |
| 8 | Supplier invoice | 05.07.01.01, 16.02.01.01 | two unconnected models: `PurchaseInvoice` (05) and `SupplierInvoice` (16) | `number_series` INV seeded | T-17a, one server document for both screens |
| 9 | Verification and VAT | 05.07.01.02, 16.02.01.02-03 | VAT `* 0.05` in views and store | `tax_codes` (D-34) | T-17a (OMR, standard codes) |
| 10 | Three-way match | 05.07.01.03 | header-level subtotal comparison, 5% hard-coded | none | T-17a, line level (section 5) |
| 11 | Invoice approval / override | 05.07.01.04, 16.02.01.04 | `approveInvoiceForPayment(id, name)`, `approveSupplierInvoice(id)`: no check | `approval_requests` | T-17a |
| 12 | AP posting | 16.02.01.05 | `postSupplierInvoiceToGL`: 5010/1050/2010 hard-coded; refused in http mode (D-30) | ledger engine (T-16) | T-17a through T-26 (section 4) |
| 13 | Payment due and readiness | 16.02.01.06 | due date shown; no proposal | none | T-17a read-only due list; T-17f aging and proposal |
| 14 | Returns, debit and credit notes | 05.08, 07.04.01.01 | `createPurchaseReturn`, `generateDebitNoteFromReturn` (VAT 5% hard-coded, GL accounts as text) | none | T-17d |
| 15 | Payment execution | 04 Banking | n/a | none | Wave 4 (T-19), not T-17 |

Duplicates in the hierarchy (VERIFIED): goods receipt appears as 05.06.01.01 and 07.03.01.02, supplier invoice as 05.07.01.01
and 16.02.01.01, approval as 05.07.01.04 and 16.02.01.04. **PROPOSED:** one server document per business object, shown by both
modules' screens, so the two modules can never disagree.

## 2. What exists and the gaps (requirement 2)

### 2.1 Web (VERIFIED)

- **Procurement store** `src/modules/procurement/services/procurementStore.tsx` (1,243 lines): 19 collections, all written to
  `localStorage` under `artify_erp_procurement_data_v1_*` (lines 149-265); no repository, no `companyId` (the provider takes only
  `children`, line 151), so every company sees the same procurement data. Seed: 5 suppliers, 3 requisitions, 11 POs, 6 GRNs,
  2 invoices, 1 return, 2 debit notes.
- **Matching:** `registerPurchaseInvoice` (lines 877-917) converts with a fixed USD rate 0.385, compares PO subtotal with the
  invoice net subtotal for the whole document and calls anything up to 5% "Variance Within Tolerance"; a missing GRN falls back to
  any GRN of the PO. `runThreeWayMatch` (lines 919-940) sets status `Matched` whatever the result, so a discrepancy becomes matched.
- **Receipts:** `createGoodsReceipt` (lines 700-741) numbers from the array length and accepts any delivered quantity (no
  over-receipt check).
- **Approvals:** PR, PO, SES and invoice approvals take an approver name as a string; nothing checks authority, limits or that the
  approver is not the creator.
- **No GL effect:** nothing in Procurement posts to the ledger.
- **Finance AP** (`src/modules/finance`): a separate `SupplierInvoice` type and seed (3 invoices); `is3WayMatched` is
  `!!(poNumber && grnNumber)` (`AccountsPayableView.tsx:82`), i.e. "both numbers were typed"; VAT `0.05` (line 58);
  `approveSupplierInvoice` sets `APPROVED_L2` directly; `postSupplierInvoiceToGL` (`financeStore.tsx:324-370`) posts
  Dr 5010 / Dr 1050 / Cr 2010 with rate 1.0 and is refused in http mode (D-30).
- **Inventory** (`src/modules/inventory`): items with FIFO, weighted-average and standard-cost methods; stock transactions of type
  `PURCHASE_GRN` carry a GRN number as text; no link to Procurement and no GL effect.

### 2.2 Server (VERIFIED)

| Reusable as is | Exists but needs care for P2P | Missing |
| --- | --- | --- |
| `companies`, `currencies` (OMR 3 minor units), `fiscal_periods` and the period service (D-31), `number_series` with PO, GRN, INV and PAY rows per company, `audit_log` (append-only), `idempotency_keys`, `attachments` (table only, no upload route), `withRls`, `defineRoute`, `allocateNumber` | `approval_requests` and `/v1/approvals`: any user with CREATE can open a request for any `documentType`/`documentId`, and the request's `requestedBy` (not the document's creator) is what `decideApproval` compares (section 7.3) | Suppliers, requisitions, purchase orders, receipts, supplier invoices, matching results, AP open items |
| Ledger: `postSystemJournal`, `postReversal`, `prepareJournalLines`, `checkPostingPeriod`, `ledgerContext`, journal guards (0008, 0011) | `memberships.approval_limit`: one amount per person per company, already used as the journal posting limit (D-36) | A posting-event record linking a document to its journal (T-26) |
| `tax_codes` (VAT-STD 5, VAT-ZERO, VAT-EXEMPT, VAT-OOS, VAT-RC 5; input 1050, output 2020; D-34) | `ROLE_PERMISSIONS`: permissions are global per role, not per module (a `procurement_manager` with CREATE may create GL journals where they are a member) | A receipt clearing (GR/IR) account and a price-variance account: none of the 36 demo accounts is one |
| Domain decimals: `addDecimal`, `subtractDecimal`, `sumDecimal`, `compareDecimal`, `convertToBase` (half-up) | `MANUAL_JOURNAL_TYPES` includes `AP_INVOICE`, and 2010 is an ordinary posting account: a manual journal can post to AP control | Decimal multiply-and-round for quantity × price and VAT on a rate |
| `decideApproval`, `can`, `findRoleConflicts` (no route uses the last one) | 2010 is kept in OMR, so foreign-currency payables posted there are not revalued (D-38 revalues only accounts kept in a foreign currency) | Module-scoped permissions, P2P roles (buyer, receiver, AP clerk), SoD rules as data |

Demo identity (VERIFIED, `apps/api/src/db/seed.ts`): the only ledger is HOLD-01 (D-27); `demo-procurement` (procurement_manager,
limit 150,000.000) is a member of IND-02 and CON-03 only, so no procurement persona exists in the company that has a ledger.
There is no accountant or warehouse persona.

## 3. Proposed data model (requirement 3, PROPOSED)

Every table carries `tenant_id` and `company_id`, money as `numeric(18,3)` decimal strings at the currency's scale, and
`created_by`/`created_by_label`/`created_at`. Nothing is deleted: drafts are cancelled, posted documents are reversed.

```
suppliers ─┐
           ├─< purchase_orders ─< purchase_order_lines ─┬─< goods_receipt_lines >─ goods_receipts ──┐
procurement_settings                                    └─< supplier_invoice_lines >─ supplier_invoices ─┤
                                                                                                         ├─ posting_events ─ journal_entries (T-16)
                                                            supplier_invoices ─ ap_open_items ───────────┘
purchase_requisitions ─< purchase_requisition_lines ─(source of)─ purchase_order_lines        (T-17b)
approval_requests (T-14) ── document_type + document_id ── purchase_orders, supplier_invoices (override)
```

| Table | Key columns | Rules |
| --- | --- | --- |
| `suppliers` | code (unique per company), name, name_ar, vat_number, cr_number, country, default currency, payment_terms_days, status `ACTIVE`/`BLOCKED`/`INACTIVE` | `vat_number` unique per company when present; a blocked supplier gets no new PO or invoice. Bank details are **not** in T-17a (P-7) |
| `procurement_settings` (one row per company) | GR/IR account, AP control account, price-variance account (P-1), price and quantity tolerances (P-3), default payment terms | Changes audited; accounts must be active posting accounts of the company |
| `purchase_orders` | number (series PO), supplier, currency, order_date, status `DRAFT`/`SUBMITTED`/`APPROVED`/`ISSUED`/`CLOSED`/`CANCELLED`, net, VAT and gross totals (server computed), approval_request_id | Header totals are derived from lines, never accepted from the request |
| `purchase_order_lines` | line_no, description, quantity, uom, unit_price, net_amount, tax_code_id, vat_amount, account_id (expense or asset), cost_center_id, profit_center_id, received_qty, invoiced_qty | `received_qty`/`invoiced_qty` changed only by posting receipts and invoices, under row lock |
| `goods_receipts` / `goods_receipt_lines` | number (series GRN), po_id, receipt_date, status `DRAFT`/`POSTED`/`REVERSED`; line: po_line_id, quantity_accepted, quantity_rejected, value (base) | Posted rows immutable (trigger); reversal refused once the quantity has been invoiced |
| `supplier_invoices` / `supplier_invoice_lines` | number (series, P-10), supplier, supplier_invoice_no, invoice_date, due_date, currency, status `DRAFT`/`MATCHED`/`EXCEPTION`/`APPROVED`/`POSTED`/`CANCELLED`/`REVERSED`, stated net, VAT, gross, match_result (jsonb snapshot at posting), override_request_id, on_hold; line: po_line_id, quantity, unit_price, net_amount, tax_code_id, vat_amount | Unique (company, supplier, supplier_invoice_no) for non-cancelled invoices (P-10); posted rows immutable |
| `ap_open_items` | supplier, invoice_id, document_date, due_date, currency, amount, base_amount, status `OPEN`/`CLOSED` | The AP sub-ledger. Created only by invoice posting; closed by payment allocations in Wave 4 |
| `posting_events` | source_type, source_id, event_type, rule_id, journal_id, created_by, created_at | Append-only; unique (company, source_type, source_id, event_type) (section 4) |
| `purchase_requisitions` / `_lines` (T-17b) | number (series PR, new), requester, status, lines with estimated price, account, cost centre | Converted lines link to PO lines |

`gl_accounts` gains a `control_kind` column (`NULL` or `AP`, `GRIR`) so the ledger can refuse manual journals on sub-ledger
control accounts (P-11). `journal_type` gains `GOODS_RECEIPT`.

**API design (PROPOSED).** All routes through `defineRoute`, `withRls`, `requirePermission` (module-scoped, P-6), one audit row per
state change in the same transaction, `idempotent: true` on every POST that creates, approves, posts or reverses.

| Route | Effect |
| --- | --- |
| `GET/POST /v1/suppliers`, `PATCH /v1/suppliers/:id` | List, create, rename, block / unblock |
| `GET/POST /v1/procurement/purchase-orders`, `GET .../:id`, `PATCH .../:id` (draft only) | Draft POs; totals computed on the server |
| `POST .../purchase-orders/:id/submit` · `/issue` · `/cancel` · `/close` | Submit opens an approval request created by the service; issue requires an APPROVED request for exactly the PO gross, decided by someone other than the PO creator |
| `GET/POST /v1/procurement/goods-receipts`, `POST .../:id/post`, `POST .../:id/reverse` | Draft, post (posting event GOODS_RECEIPT), reverse |
| `GET/POST /v1/payables/invoices`, `POST .../:id/match` (dry run, stores nothing), `/submit-override`, `/post`, `/reverse`, `/hold`, `/release` | Invoice life cycle; post re-runs the match from database state |
| `GET /v1/payables/open-items?asOf=`, `GET /v1/payables/due?dueBy=` | Sub-ledger and payment readiness (read only) |
| `GET /v1/payables/reconciliation?asOf=` | AP sub-ledger total vs AP control balance; GR/IR balance vs unmatched receipts |
| `GET /v1/posting-events?sourceType=&sourceId=` | Drill from a document to its journals |

## 4. T-26 first slice: the document posting layer (requirement 4, PROPOSED)

T-26 ("event and posting layer for all modules") starts inside T-17 with the smallest piece that P2P needs and nothing more.

1. **Posting rules as pure domain functions** (`packages/domain/src/posting.ts`): `receiptPostingLines(receipt, settings)` and
   `invoicePostingLines(invoice, match, settings)` return `JournalLineInput[]` plus a header. Each rule has an id and version
   (for example `P2P-GRN-1`), stored on the event, so a later rule change never rewrites history. No rule tables or rule
   editor in this slice.
2. **Synchronous, in the document's transaction.** No worker exists (B6), so the document state change, the posting event, the
   journal (through `postSystemJournal`, which applies every T-16 rule: balance, open period, active posting accounts, rounding)
   and the audit rows commit together or not at all. A refusal from the ledger refuses the document action with the same reasons.
3. **Exactly once.** The service locks the source document `FOR UPDATE`, returns the existing journal if an event for the same
   (source, event type) exists, and otherwise posts. The unique index on `posting_events` is the backstop for concurrent requests.
4. **Reversal is an event too:** `GOODS_RECEIPT_REVERSED` and `SUPPLIER_INVOICE_REVERSED` post through `postReversal` and link
   to the original event.
5. **Control accounts:** a database guard refuses lines on accounts with a `control_kind` unless the journal's voucher type is a
   sub-ledger type (`GOODS_RECEIPT`, `AP_INVOICE`); the API removes `AP_INVOICE` from `MANUAL_JOURNAL_TYPES` (P-11).
6. **Who may post:** a document posting is a system posting governed by the document's own permission and approvals (PO
   approval, match or override), not by the D-36 amount gate, in the same way year-end and revaluation are today.

Not in the first slice: an outbox and asynchronous consumers (notifications, payment proposals to Treasury), configurable posting
rules, events from other modules.

## 5. Three-way matching (requirement 5, PROPOSED rules; tolerances DECISION NEEDED)

Matching is per invoice line against its PO line and the accepted receipt quantity of that PO line. It is deterministic, stored
nowhere until posting (the dry run returns it), and re-run from database state at posting under row locks on the PO lines, so
two invoices cannot both consume the same received quantity.

| Check | Rule | Result if it fails |
| --- | --- | --- |
| Supplier | Invoice supplier = PO supplier; supplier ACTIVE | Refused (not overridable) |
| Currency | Invoice currency = PO currency | Refused (not overridable) |
| Duplicate | No other non-cancelled invoice with the same supplier and supplier invoice number | Refused (not overridable) |
| Quantity | invoiced so far + this line ≤ accepted received quantity (+ quantity tolerance, P-3) | EXCEPTION |
| Price | invoice unit price vs PO unit price within the price tolerance (P-3) | EXCEPTION |
| VAT | line VAT = round half-up (net × rate of the line's tax code at the invoice date), to the currency's decimals; the supplier's stated VAT may differ only by the VAT tolerance (P-3, P-8) | EXCEPTION |
| Totals | stated net + stated VAT = stated gross, exactly; line nets sum to stated net | Refused (entry error) |
| PO state | PO ISSUED (not cancelled or closed) | Refused |

Outcome: `MATCHED` (all checks exact), `WITHIN_TOLERANCE` (posts; differences shown) or `EXCEPTION` (cannot post). An exception
posts only with an **override**: an approval request of type `supplier_invoice_override`, created by the service (never through
the generic route), approved under `decideApproval` by someone other than the invoice's creator, for the amount P-3 defines;
reason required; audited. Two-way matching (no receipt) and invoices without a PO are not allowed in T-17a (P-4).

## 6. Accounting entries and posting rules (requirement 6)

The ledger engine is T-16's (VERIFIED). The entries below are **PROPOSED**; the choice between models is P-1, and the GR/IR and
price-variance account codes must come from the owner (the demo chart has neither; none is invented here).

**Model A, receipt accrual (recommended):** a liability is recognised when goods or services are accepted.

| Event | Debit | Credit | Amount |
| --- | --- | --- | --- |
| PO approved or issued | none (commitment only; budget control is Wave 7) | | |
| Goods receipt posted (non-stock line) | PO line's account (expense or asset), with its cost and profit centre | GR/IR clearing | accepted qty × PO unit price, rounded half-up to 3 decimals per line |
| Supplier invoice posted | GR/IR clearing (matched qty × PO price) | | value received |
| | Price difference: price-variance account, or the PO line's account (P-1) | | invoice net − value received (either side) |
| | Input VAT (tax code input account, 1050) for the recoverable part (P-8) | | line VAT |
| | | AP control (2010) | invoice gross |
| Receipt or invoice reversed | mirror of the original journal (`postReversal`) | | |
| Reverse-charge line (VAT-RC) | Input VAT 1050 | Output VAT 2020 | net × rate (advisor, P-8) |

**Model B, invoice only:** receipts post nothing; the invoice posts Dr line account, Dr input VAT, Cr AP control. Simpler, and
what the web demo does, but goods received and not yet invoiced are not accrued at period end.

Stock items: Inventory valuation is Wave 5. **PROPOSED:** in Wave 2 every PO line carries an expense or asset account, and stock
items wait for Wave 5 (P-2). Foreign currency is not in T-17a (P-9). Payments are Wave 4: T-17 stops at "posted and due".

Reconciliations that must hold to the baisa: AP control balance = sum of open AP items (base); GR/IR balance = value of accepted
receipts not yet invoiced (model A).

## 7. Isolation, permissions, SoD and audit (requirement 8)

### 7.1 Isolation (PROPOSED, following T-09 and T-16 as built)
All new tables join RLS (tables 20 and onward): the same tenant and `afe_company_in_scope` policies as the finance tables,
column-limited grants to `afe_app`, no DELETE grant, `anon` and `authenticated` revoked; added to `RLS_TABLES`, `rls.test.ts`,
`EXPECTED_TABLES` (`ops/verifyRestore.ts`) and the rollback test. Branch is a dimension, not an access boundary (D-37): a PO line
can carry a profit centre; no branch isolation is built.

### 7.2 Permissions and segregation of duties (DECISION NEEDED, P-6)
Today permissions are global per role (VERIFIED). **PROPOSED:** permission checks scoped to a module (`procurement`, `payables`,
`ledger`), and a default matrix for the owner to confirm:

| Action | Proposed holders | SoD rule (PROPOSED) |
| --- | --- | --- |
| Supplier create / block | procurement manager, CFO | creator of a supplier may not post its invoices (P-7) |
| PO create, submit | buyer, procurement manager | |
| PO approve | APPROVE holder within limit | never the PO creator (enforced against the PO's `created_by`) |
| Goods receipt post | receiver (warehouse) | receiver ≠ PO creator (P-6) |
| Invoice enter, match | AP clerk, finance manager | |
| Invoice override approve | finance manager, CFO within limit | never the invoice creator |
| Invoice post | AP clerk, finance manager | never the PO approver (P-6) |
| Reverse receipt or invoice | CFO, finance manager | |

### 7.3 Approval integrity (VERIFIED weakness, PROPOSED design)
For journals today, `decideApproval` compares the approver with the approval request's `requestedBy`, and anyone with CREATE can
open a request for any document through `POST /v1/approvals`; `submitJournal` also records the submitter, not the journal's creator.
So a journal's creator can approve their own journal when a colleague submitted it, for example the demo COO (CREATE and APPROVE,
limit 1,000,000.000) creating a 900,000.000 journal that the finance manager submits and later posts
(`apps/api/src/routes/approvals.ts`, `apps/api/src/finance/ledger.ts` `submitJournal` and `approvalGate`; read in code, not yet
shown by a test). For P2P documents:
requests are created only by the document service, the document's `created_by` is passed to `decideApproval`, and the gate
checks status, amount and document link. The existing journal path is reported separately and left unchanged.

### 7.4 Audit
Every create, update, submit, approve, issue, post, reverse, hold and override writes one `audit_log` row with before and after in
the same transaction; a refused request leaves no row, no number and no journal. Posted receipts, invoices, their lines and
`posting_events` are immutable by trigger, as in migration 0008.

## 8. Oman VAT, OMR precision and configurable tax (requirement 7)

| Point | Level | Proposal |
| --- | --- | --- |
| OMR has 3 decimals (baisa) | VERIFIED (`currencies.minor_units`) | All amounts `numeric(18,3)` at the currency's scale; decimal strings end to end |
| Rounding half-up away from zero | VERIFIED (D-33) | Same for line amounts and VAT; entered amounts with too many decimals are refused, not rounded |
| Standard rate 5% from 16 April 2021, zero-rated, exempt, out-of-scope and reverse-charge treatments | VERIFIED as configured defaults (D-34), **to be confirmed with a tax advisor** | Tax code on every PO and invoice line, looked up by effective date |
| Input VAT recoverable only with a valid tax invoice showing the supplier's VAT number; time limits; blocked or partly recoverable input VAT | INFERRED, not confirmed | Supplier VAT number captured; a recoverable percentage on the tax code, 100 by default (P-8); time limits not enforced until the advisor confirms |
| VAT on imported goods is paid at customs, not on the supplier's invoice | INFERRED | Not in T-17; a customs document type later (P-8) |
| Rate for VAT on foreign-currency invoices | DECISION NEEDED | Foreign currency is out of T-17a (P-9) |
| E-invoicing | DECISION NEEDED | Any requirement of the Oman Tax Authority to be checked with the advisor before go-live; nothing assumed |
| Quantity and unit-price precision | DECISION NEEDED (P-12) | Proposed: quantity 3 decimals, unit price 6, line amount rounded to the currency |

New domain function: `multiplyAndRound(a, b, scale)` (and percentage) on BigInt, half-up, tested above 2^53.

## 9. Implementation sequence (PROPOSED)

| Slice | Contents | Blocked by |
| --- | --- | --- |
| **T-17a** (first slice, section 10) | Supplier master (minimal), OMR PO with approval and issue, goods receipt with posting, supplier invoice with three-way match, override, AP posting, open items and due list, AP and GR/IR reconciliation, first T-26 slice, control-account lock | P-1, P-3, P-5, P-6, P-10, P-11, P-16 |
| T-17b | Web: procurement repository with `mock` and `http` (T-08 scope headers), PO, receipt and invoice screens and Finance AP on the API in http mode; mock mode and the public demo unchanged | T-17a, P-15 |
| T-17c | Purchase requisitions and approval, PR to PO | P-5 |
| T-17d | Returns, supplier credit notes, debit notes | P-1, P-8 |
| T-17e | Service receipts, partial and multiple receipts and invoices beyond the slice, receipt inspection, PO close rules | P-4 |
| T-17f | Foreign-currency POs and invoices, FX differences, per-currency AP accounts | P-9 |
| T-17g | AP aging buckets and payment proposal handed to Treasury (read only until Wave 4) | P-13 |
| Not Wave 2 unless the owner says so | RFQ, quotations and award (05.03, 05.04), planning (05.01), contracts and evaluation (05.09 beyond the master), blanket POs, landed cost, import VAT, budget commitments (Wave 7), inventory valuation (Wave 5), payments (Wave 4), approval chains (B6) | |

## 10. Smallest vertical slice T-17a and acceptance criteria (requirement 10)

**Scope:** company HOLD-01 (the only ledger, D-27), base currency OMR only (other currencies refused with a reason, as T-16a did),
non-stock lines only, one approval level, PO → receipt → invoice → AP posting → due list. API, database and domain, with tests.
The web wiring is T-17b, because Procurement has no repository and writes to `localStorage`; doing both in one change mixes two
risks.

**Proposed migrations (not created):** `0012_p2p_core` (generated: enums, the eight tables of section 3 except requisitions,
`gl_accounts.control_kind`, `journal_type` value `GOODS_RECEIPT`) and `0013_p2p_guards_rls` (custom: immutability and
control-account triggers, RLS, grants), each with a rollback script. The enum value is added in its own statement because
PostgreSQL cannot use a new enum value in the transaction that adds it.

**Acceptance criteria (measurable):**

1. Migrations apply on a fresh embedded database and on PostgreSQL 16 in CI; rollback scripts revert them; nothing is applied to a hosted database.
2. Happy path test: a PO with two lines totalling OMR 1,000.000 net and 50.000 VAT (VAT-STD) is approved by another user within their limit and issued; a full receipt posts one balanced journal; a matching invoice for 1,050.000 posts one balanced journal and one open item of 1,050.000 with the due date from the payment terms; the trial balance balances; AP reconciliation and GR/IR reconciliation differences are 0.000.
3. Refused with reasons and nothing stored: PO approval by its creator or over the approver's limit; receipt on a PO that is not issued; quantity above the ordered quantity (plus tolerance); invoice from a blocked supplier, in another currency, with a duplicate supplier invoice number, or with totals that do not add up; posting into a period that is not open.
4. A price or quantity difference outside tolerance gives EXCEPTION, and posting is refused until an override approved by someone other than the invoice creator exists; the override is audited with its reason.
5. Exactly once: replaying a post with the same idempotency key returns the same result; two concurrent posts of the same document create one journal; two concurrent invoices cannot both consume the same received quantity.
6. Posted receipts, invoices, their lines and posting events cannot be updated or deleted through the API, as `afe_app` or by direct SQL as the owner; a receipt that has been invoiced cannot be reversed; reversal posts a linked mirror journal once.
7. One audit row per state change, in the same transaction; a failed request leaves no audit row, no journal and no consumed number.
8. Users of another company or tenant cannot read or change any P2P row; `afe_app` cannot delete; Data API roles have no access.
9. A manual journal on the AP control or GR/IR account is refused by the API and by the database (if P-11 is approved).
10. The permission and SoD matrix agreed under P-6 is enforced from database state, with a test per rule.
11. All money is decimal strings; VAT and line rounding are tested on boundary values and on amounts above 2^53 baisa.
12. Gate: `npm run lint`, `npm test`, `npm run build`, `npm run e2e`, `npm run lint:api`, `npm run test:api` pass, `bun audit` stays at 0; mock mode and the public demo unchanged; governance 04 and the plan updated.

**Test strategy:**

| Layer | Tests |
| --- | --- |
| Domain | `multiplyAndRound`, VAT per line, matching engine on a fixture table (exact, within tolerance, each exception type, cumulative quantities), posting rule functions (balanced, correct accounts, rule ids) |
| Database | Immutability and control-account triggers, even as owner; unique posting events; RLS on every new table; rollback scripts |
| API | The happy path; every refusal in criterion 3; override flow; permission and SoD matrix; idempotent replay; concurrency (two posts, two invoices); reconciliations after each step; trial balance |
| Web (T-17b) | Repository http tests with mocked `fetch`; store in http mode (loading, error, company switch); existing procurement and finance tests and e2e unchanged in mock mode |

## 11. Owner decision checklist (DECISION NEEDED)

| Id | Question | Blocks | Recommendation (PROPOSED) |
| --- | --- | --- | --- |
| P-1 | Accounting model: receipt accrual with a GR/IR clearing account (A) or invoice only (B)? Which account codes for GR/IR and price variance, or should price differences go to the PO line's account? | T-17a | A; owner names the accounts |
| P-2 | Stock items before Wave 5: expense or asset accounts only in Wave 2, or an inventory account without item valuation? | T-17a | Non-stock only until Wave 5 |
| P-3 | Tolerances: price (percentage, absolute, or the smaller of both), quantity, VAT rounding; the amount an override approval is measured on (difference or invoice gross) | T-17a | Owner sets values; no default is assumed |
| P-4 | Two-way matching for services or POs without receipts; invoices without a PO | T-17a, T-17e | Not allowed in T-17a |
| P-5 | Approvals: is PR approval required; are PO limits the same `approval_limit` used for journals, or a separate limit per document type; multi-level chains (B6) | T-17a, T-17c | Same limit for the slice; chains later |
| P-6 | Roles and SoD: module-scoped permissions; new roles (buyer, receiver, AP clerk); the matrix in 7.2, including receiver ≠ PO creator and poster ≠ PO approver; demo personas and a procurement persona in HOLD-01 | T-17a | Adopt 7.2 after review |
| P-7 | Supplier master: per company or shared across the tenant; mandatory fields (VAT number, CR number); duplicate rules; bank details in Wave 2 or Wave 4 and who may change them | T-17a | Per company, VAT number unique, bank details in Wave 4 |
| P-8 | VAT (with an advisor): recoverable percentage and blocked input VAT; reverse charge in AP; import VAT; supplier-stated versus computed VAT; e-invoicing | T-17a (standard codes), T-17d | Confirm before real data |
| P-9 | Foreign currency: rate date for invoices, treatment of the rate difference between receipt and invoice, AP accounts per currency so D-38 revalues them | T-17f | Out of T-17a |
| P-10 | Numbering: series and prefixes for PR, PO, GRN and supplier invoices; yearly reset (like D-29); scope of the supplier invoice number duplicate check | T-17a | Existing PO and GRN series; a new series for supplier invoices |
| P-11 | Lock AP control and GR/IR against manual journals (removes `AP_INVOICE` from manual journal types) | T-17a | Yes |
| P-12 | Quantity and unit-price precision; units of measure (no conversion in Wave 2) | T-17a | Quantity 3, price 6 decimals |
| P-13 | Payment terms catalogue, due-date basis (invoice date or receipt date), what "ready for payment" means (posted, approved, not on hold, due) | T-17a, T-17g | Invoice date + terms days |
| P-14 | Posting dates: receipt date and invoice date must be in an open period, or post to the next open period | T-17a | Refuse outside an open period |
| P-15 | Web in http mode: procurement screens outside the slice show demo data read-only (like D-30) or are hidden; `localStorage` writes stop in http mode | T-17b | Read-only with a notice; no `localStorage` in http mode |
| P-16 | Demo data: HOLD-01 as the P2P demo company; which of the five fictional suppliers and documents to seed | T-17a | HOLD-01, the existing fictional seed |

## 12. Dependencies and risks (requirement 9)

**Dependencies:** T-16 ledger, periods, VAT codes and approval gate (merged); T-14 approvals (merged; the integrity point in 7.3);
T-08 company context (Procurement not yet scoped); T-09 RLS (migrations 0003-0011 not applied to any hosted database); T-07
sign-in (dormant; tests use the dev token); D-02 hosting (approved, not created; not needed for T-17, which deploys nothing).

| Risk | Mitigation |
| --- | --- |
| Accounting model or tolerances decided late force re-posting | P-1 and P-3 before T-17a; rule ids versioned on posting events |
| Approval integrity (7.3) copied into P2P | Service-created requests, document creator passed to `decideApproval`, tests per SoD rule |
| Global permissions let one role act across modules | Module-scoped checks (P-6) before P2P routes go live |
| AP sub-ledger drifts from the control account | Control-account lock (P-11), reconciliation endpoint and test |
| Two invoices consume the same receipt | Row locks on PO lines and a database check that invoiced ≤ received |
| VAT rules assumed wrongly | Advisor confirmation (P-8); recoverable percentage configurable; out-of-slice cases refused, not guessed |
| Two web models (05 and 16) and `localStorage` disagree with the server | One server document; http mode stops `localStorage` writes (P-15); mock mode unchanged |
| pglite and PostgreSQL 16 differ on new triggers or enum changes | Both run in CI; enum value in its own statement |
| Scope creep across 30 procurement transactions | Slices in section 9; RFQ and planning out of Wave 2 |
| Stock receipts before Wave 5 misstate inventory | Non-stock only (P-2) |

## 13. Governance corrections (proposed here, applied 2026-12-15 after T-17a)

The task register [04](../governance/04-phases-and-task-tracking.md) is behind `main` (VERIFIED with `git merge-base` at
`3a738dc`). The owner approved these corrections after T-17a was merged; they were applied to register 04 with `main` at `f5cef7b`:

| Row | Says | `main` shows | Proposed text |
| --- | --- | --- | --- |
| T-06 | "This branch `docs/t06-governance-architecture`, awaiting approval" | merged, PR #3 | **Merged** (PR #3); owner-supplied documents still missing |
| T-12 | "Branch `feature/t12-frontend-decisions` … awaiting owner decision D-25" | merged, PR #9; D-25 approved | **Merged** (PR #9); D-25 approved 2026-12-14 |
| T-13 | "T-13c on branch `feature/t13c-audit-trail`" | merged, PR #11 | T-13a merged (PR #10), **T-13c merged** (PR #11); T-13b, d, e, f wait for owner decisions |
| T-14 | "Branch `feature/t14-approval-workflow` … migrations 0005 and 0006 not applied" | merged, PR #12; T-14b merged, PR #15 | **Merged** (PR #12, T-14b PR #15); migrations 0005 and 0006 not applied to any hosted database |
| T-15 | "Pilot on branch `feature/t15a-finance-route-tabs`" | merged, PR #14 | Audit merged (PR #13), **pilot merged** (PR #14) |
| T-16 | "built on branch `claude/eager-cerf-k8qrkr`" | merged, PRs #17 and #18 | **Merged** (PRs #17, #18); migrations 0007-0011 not applied to any hosted database |
| Header | "Status is as of `main` at `c9b138b`" | `3a738dc` | update the commit |
| Phase C row | "Not started (Finance has front-end-only validation from T-02)" | Wave 1 on the server | Wave 1 (Finance core) built on the API, not deployed; waves 2-10 not started |

## 14. T-17c: purchase requisitions (built 2026-12-15, defaults D-56 to D-59)

| Part | What was built |
| --- | --- |
| Schema (migration 0014) | `purchase_requisitions` (number from a new yearly PR series, title, needed-by date, status DRAFT, SUBMITTED, APPROVED, CONVERTED, CANCELLED, estimated total before VAT, approval request, the PO it became) and `purchase_requisition_lines` (quantity, unit, estimated unit price, account, cost centre); `purchase_order_lines.requisition_line_id` links a converted PO line to its requisition line |
| Database rules (migration 0015) | RLS tables 30 and 31 with the 0013 model (company scope, insert only as a DRAFT by the signed-in user), column-level grants, no delete of headers; a guard allows only DRAFT → SUBMITTED → APPROVED → CONVERTED (rejection back to DRAFT, cancel before conversion), fixes the amount and date after DRAFT and everything once CONVERTED or CANCELLED, and accepts conversion only into a PO of the same company; lines change only while DRAFT; a PO line may point only at a requisition line of its own company. Rollbacks in `apps/api/rollback/` |
| API | `GET/POST /v1/procurement/requisitions`, `GET/PATCH /:id`, `POST /:id/submit, /approve, /reject, /cancel, /convert` (`apps/api/src/p2p/requisitions.ts`); approval with `decideApproval` on the estimated total, type `purchase_requisition`, refused by `/v1/approvals`; conversion creates the draft PO through the normal PO service (account, VAT code and dimension checks on the order date) in the same transaction; every step audited |
| Web | 05.02 renders `ServerRequisitionsView` in http mode (create, submit, approve, reject, cancel, convert with supplier, VAT code and price per line); the PO detail shows the requisition it came from; demo mode unchanged |
| Tests | `apps/api/src/requisitions.test.ts` (happy path, refusals, SoD, limit, whole conversion, link kept on PO edit, database rules, company isolation); web repository and screen tests |
| Not built | Partial or split conversion, RFQ and quotation steps, approval chains or delegation, budget checks, department requesters without buying rights |

## 15. T-17d: purchase returns, supplier credit notes and debit notes (built 2026-12-15, defaults D-60 to D-67)

P-1 (the accounting model) was decided as option A in T-17a; P-8 (VAT) is still open, so D-65 takes the most conservative reading
(reverse at the original rate) until a tax advisor confirms it.

| Part | What was built |
| --- | --- |
| Schema (migration 0016) | `purchase_returns` and `purchase_return_lines` (against one posted goods receipt and its lines, PRET series), `supplier_credit_notes` and `supplier_credit_note_lines` (kind CREDIT_NOTE or DEBIT_NOTE, against one posted invoice and its lines, PCN and PDN series, the supplier's document number and printed figures); `ap_open_items.invoice_id` is now nullable and `credit_note_id` added, with a check that exactly one is set |
| Database rules (migration 0017) | RLS tables 32 to 35 with the 0013 model; column-level grants (lines are written once, posting sets only their value or clearing; no deletes); the 0013 document guard on both headers (POSTED only becomes REVERSED with its reversal journal); a document points only at a posted receipt or invoice of its own company, order and supplier; a line only at a line of that source document and the same order line; a note's AP item is negative and an invoice's is not, in the document's company. The control-account guard is unchanged: returns post as GOODS_RECEIPT and notes as AP_INVOICE vouchers. Rollbacks in `apps/api/rollback/` |
| Domain | `returnPostingLines` (rule P2P-RET-1) and `creditNotePostingLines` (rule P2P-CRN-1) in `@artify/domain` `p2p.ts` |
| API | `GET/POST /v1/procurement/returns`, `GET /:id`, `POST /:id/post, /reverse, /cancel`; `GET/POST /v1/payables/credit-notes`, `GET /:id`, `POST /:id/post, /reverse, /cancel` (`apps/api/src/p2p/returns.ts`); posting through the posting layer (locked document, posting event, exactly once); open items list both kinds (`documentType`, `documentNumber`); receipt and invoice reversal refused while a posted return or note stands |
| Web | 05.08 renders `ServerReturnsView` in http mode (returns from a posted receipt; credit notes with the supplier's number and figures, debit notes with VAT computed by the server; post, cancel, reverse); the AP sub-ledger panel names notes; demo mode unchanged |
| Tests | `apps/api/src/returns.test.ts` (return after invoicing and the credit note that clears it, exact figures, duplicate number, SoD, price-only debit note, exact remainders over two notes, reversal order, database rules, company isolation, reconciliation after every step); domain posting-rule tests; web repository and screen tests |
| Not built | RMA and shipping, replacement deliveries, service returns, credit notes without an invoice or in another currency, rebates, tolerances or overrides on notes, VAT return mapping, settlement against payments (Wave 4) |

## 16. T-17e: service lines, partial receipts and invoices, inspection, closing orders (built 2026-12-15, defaults D-68 to D-75)

P-4 (two-way matching for services, invoices without a PO) is still open, so D-69 keeps three-way matching for services and D-43
(no invoice without an order). Partial and multiple receipts and invoices already worked in T-17a (open-quantity checks, exact
GR/IR remainder on the last invoice); T-17e adds tests for them and the cancel of a draft receipt.

| Part | What was built |
| --- | --- |
| Schema (migration 0018) | `purchase_order_lines.line_type` (GOODS or SERVICE) and `inspection_required` (never on a service line, check); `goods_receipt_lines.inspection` (NOT_REQUIRED, PENDING, INSPECTED), `inspection_note`, `inspected_by`, `inspected_by_label`, `inspected_at`; `purchase_orders.closed_by`, `closed_by_label`, `closed_at`, `close_reason`. No new table |
| Database rules (migration 0019) | Column grants for closing and inspecting; receipt lines get their own guard (on the receipt's order and company, no rejected quantity on a service line, PENDING exactly when the order line needs inspection, one inspection by someone other than the receipt's recorder that keeps the delivered quantity); a receipt cannot post with a pending line; an order closes only from ISSUED, with who, when and why, once GR/IR is cleared on every line and no draft document is open; the line type and inspection flag are fixed after DRAFT; nothing on a closed order's lines changes; no receipt, invoice, return or note is inserted against a closed order. Rollbacks in `apps/api/rollback/` (0019 puts the 0013 receipt line guard back) |
| Domain | `inspectionErrors`, `closeBlockers` and `shortClosedQty` in `@artify/domain` `p2p.ts` |
| API | `POST /v1/procurement/purchase-orders/:id/close` (`po.issue`), `POST /v1/procurement/goods-receipts/:id/inspect` and `/cancel` (`receipt.post`); `lineType` and `inspectionRequired` on order lines; inspection fields on receipt lines; close fields on orders; every receipt, invoice, return and note action refused against a closed order |
| Web | 05.05: a type (goods or service) and an inspection flag per line, Close on an issued order with a reason, close details and short-closed quantities on a closed order; 05.06: service lines labelled as confirmed, pending and inspected lines, an Inspect dialog (rejected quantity and note per pending line), Cancel on a draft; demo mode unchanged |
| Tests | `apps/api/src/receiptsClose.test.ts` (three partial receipts with rounding and an over-receipt refused, two partial invoices clearing the exact remainder, service confirmation and its match exception beyond what was confirmed, inspection SoD and quantity rules in the service and the database, closing refused then allowed with short-close, closed orders final, database close and line guards, reconciliation after every step); domain tests; web screen tests |
| Not built | Automatic close, reopening a closed order, over-delivery tolerances, service entry sheets, timesheets and milestones, inspection plans and sampling, a link to module 13 Quality, two-way matching and invoices without a PO (P-4) |

## 17. T-17f: foreign-currency orders and invoices, FX differences, AP accounts per currency (built 2026-12-15, defaults D-76 to D-84)

P-9 is still open, so the most conservative answers are applied as changeable defaults: receipts at the receipt date's rate,
invoices at the posting date's rate, the difference to the FX gain/loss account on the invoice, one AP control account per
currency, and no returns or notes on foreign orders.

| Part | What was built |
| --- | --- |
| Schema (migration 0020) | `purchase_orders.exchange_rate`, `base_gross_total`; `purchase_order_lines.received_base`, `cleared_base`; `goods_receipts.exchange_rate`; `goods_receipt_lines.base_value`; `supplier_invoices.exchange_rate`, `base_gross`; `supplier_invoice_lines.clearing_base`. No new table |
| Database rules (migration 0021) | Backfill of the base columns for existing rows; column grants; the order's currency, rate and base total change only while DRAFT and a base-currency order has rate 1; a receipt's or invoice's rate is fixed once posted; base values follow the line guards; an open item's currency matches its invoice; the AP control guard lets only the FX revaluation journal (FXR-) post base-only lines to a foreign AP account. Rollbacks in `apps/api/rollback/` |
| Domain | `proportionalBase`, `foreignInvoicePostingLines` in `p2p.ts`; `prepareJournalLines` option `system` for the revaluation; `toScaled` accepts trailing zeros |
| API | Supplier currency (with its AP account); order, receipt and invoice rates and base amounts in the DTOs; approval in base currency; reconciliation over every AP control account with `byCurrency`; demo seed adds 2012 (AP USD) and supplier SUP-0004 (USD) |
| Web | 05.05: the supplier's currency on the order, its OMR equivalent and rate; 05.06: receipt value with its GR/IR value; 05.07: stated amounts in the invoice currency with its decimals and the OMR equivalent; 16.02: AP per currency and open items with their OMR amount; demo mode unchanged |
| Tests | `apps/api/src/foreignCurrency.test.ts` (USD order approved in OMR, receipts at two rates, invoice journal with the FX difference, revaluation allowed only to the system, reversal, refused return and credit note, re-invoice and close, database guards); domain and web screen tests |
| Not built | Realised FX on payment (T-17g), returns and notes in a foreign currency, rate overrides per document, more than one AP account per currency |

## 18. T-17g: AP aging and the payment proposal for Treasury (built 2026-12-15, defaults D-85 to D-88)

P-13 is still open, so the proposal follows D-52 (invoice date plus terms; posted, due and not on hold) and stays read only until
payments (Wave 4).

| Part | What was built |
| --- | --- |
| Schema | None: both reports are computed from `ap_open_items` on each request; no migration |
| Domain | `@artify/domain` `payables.ts`: `daysPastDue`, `agingBucket`, `agePayables` (per supplier and currency, base totals at booking rates), `paymentProposal` (due and not on hold, netted with every open note of the supplier and currency, holds listed, groups with a net of zero or less not proposed) |
| API | `GET /v1/payables/aging?asOf=` and `GET /v1/payables/payment-proposal?payBy=` (procurement `view`, active company, RLS) |
| Web | Finance 16.02 in http mode: an AP aging table with an "As of" date and the payment proposal with a "Due by" date, per supplier and currency, holds and credits shown; no action buttons; demo mode unchanged |
| Tests | `apps/api/src/payablesAging.test.ts` (buckets on two dates with a credit note and a USD invoice, proposal on two dates, holds, nothing changed, company scope); domain and web tests |
| Not built | Storing, approving or exporting a proposal, payment runs, bank files, realised FX on payment, early-payment discounts, a payment-terms catalogue (all Wave 4 or P-13) |
