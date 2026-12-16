# ADR 0007: T-18 Wave 3, Order-to-Cash on the database (assessment and plan)

Status: **T-18a APPROVED and BUILT on a branch (2026-12-15)**; the owner then authorised T-18b to T-18h to be built one after another on 2026-12-15 (one pull request each, merged together at the end), with the conservative defaults recorded as **Owner may change**. **T-18b to T-18h BUILT on branches.** The owner approved the T-18a plan
with the recommended answers as changeable defaults (D-89 to D-99, section 15). No hosted database, production setting or
deployment was touched; migrations 0022-0023 are not applied anywhere hosted. Sections 1 to 14 are the original assessment. Every proposal below is marked PROPOSED; every
question the owner must answer is in section 11 (S-1 to S-18) and marked DECISION NEEDED. Where a recommendation leaves a value
open, the plan does not invent one. The assessment is as inspected on 2026-12-15, `main` at `6e24006` (Wave 2 merged, PR #25).

Scope: module 06 Sales & CRM, module 16 Accounts Receivable (16.03) and the posting of their documents into the T-16 ledger.
Delivery of stock (module 07) and its valuation are Wave 5; bank accounts, payments and bank reconciliation are Wave 4. All names,
amounts and accounts in examples are fictional demo values, not policies.

Evidence levels follow [docs/README.md](../README.md): VERIFIED (read in the code on `main`), PROPOSED (this plan), DECISION
NEEDED (owner).

## 1. The O2C lifecycle

| # | Stage | Hierarchy transactions (VERIFIED, [02a](../governance/02a-module-hierarchy-level-4.md)) | Web demo today (VERIFIED) | Server today (VERIFIED) | Proposed |
| --- | --- | --- | --- | --- | --- |
| 0 | Lead, qualification, conversion | 06.01.01.01-04 | `addLead`, `convertLead`, simulated AI scoring | none | T-18g (no ledger effect) |
| 1 | Customer master and contacts | 06.02.01.01-03 | 4 customers in `salesCrmStore.tsx` (`cust-1`..); Finance keeps its own (`CUST-001`..) | none | T-18a: one master for 06 and 16.03 (S-4) |
| 2 | Credit limit and terms | 06.02.01.04 | `updateCreditLimit` stores `availableCreditOMR`; never recomputed when orders or invoices change | none | T-18a, exposure computed on the server (S-3) |
| 3 | Opportunity, pipeline, activities | 06.03, 06.04 | full demo screens | none | T-18g |
| 4 | Quotation, pricing, discounts, approval | 06.05.01.01-04 | `createQuotation`, `approveQuotation(id, approverName)`: any name, no rule | `approval_requests` (generic) | T-18e (S-5, S-13) |
| 5 | Sales order and approval | 06.06.01.01-02 | `createSalesOrderFromQuotation` books the order as `'Credit Approved'` even when its own check says `'Credit Limit Exceeded / Blocked'` | `number_series` SO seeded | T-18a |
| 6 | Fulfilment, delivery note | 06.06.01.03, 06.07.01.01 | `createDeliveryNoteFromSO`, `confirmDeliveryNote`; no stock movement | none | T-18a, quantities only (S-2) |
| 7 | Customer invoice (06 "AR Invoice", 16.03 "Customer Invoices") | 06.07.01.02, 16.03.01.01 | two unconnected models: `ARInvoice` (06, from a delivery) and `CustomerInvoice` (16.03, direct); VAT `* 0.05` hard-coded; floating-point money | `number_series` INV seeded, journal type `AR_INVOICE`, accounts 1020 and 2020, `tax_codes` (D-34) | T-18a, one server document for both screens |
| 8 | AR posting | 16.03 | none: neither store posts to the ledger | ledger engine (T-16), posting layer (T-26 first slice, T-17) | T-18a |
| 9 | Credit note | 06.07.01.03, 16.03.01.02 | `createCreditNote` (06), free-standing; no ledger | none | T-18d |
| 10 | Customer advance | 06.07.01.04 | `recordCustomerAdvance` | none | T-18c (S-9, S-7 VAT on advances) |
| 11 | Customer receipt and allocation | 16.03.01.03-04 | `settleInvoicePayment` (06) and a receipt modal (16.03) allocating to one invoice; no bank side | none | T-18c (S-9) |
| 12 | AR aging, dunning | 16.03.01.05 | aging tab; "Dunning Level 2" is static text | none | T-18c aging, T-18f dunning (S-11) |
| 13 | Customer service | 06.08 | complaints, service requests, surveys | none | not in Wave 3 slices (section 9) |
| 14 | Bank deposit and reconciliation | 04 Banking | n/a | none | Wave 4 (T-19), not T-18 |

Duplicates in the hierarchy (VERIFIED): customer invoice appears as 06.07.01.02 and 16.03.01.01, credit note as 06.07.01.03
and 16.03.01.02. **PROPOSED:** as in Wave 2, one server document per business object, shown by both screens.

## 2. What exists and the gaps

### 2.1 Web (VERIFIED)

- `src/modules/sales-crm/services/salesCrmStore.tsx` (2,066 lines) holds leads, customers, opportunities, activities, quotations,
  sales orders, delivery notes, AR invoices, credit notes, advances, complaints, service requests and surveys; it reads and writes
  `localStorage` under `artify_erp_sales_crm_*`. It has no repository and no http mode.
- Money is JavaScript `number` throughout (`grandTotalOMR`, `lineSubtotalOMR`), VAT is `lineSub * 0.05`; nothing is a decimal
  string and nothing is rounded to the baisa.
- The credit check is a label: `creditCheckStatus` is computed once, and the order is still created with `status: 'Credit
  Approved'`. `availableCreditOMR` is stored, so it goes stale as soon as an order or invoice changes.
- Approvals take a free-text approver name (`approveQuotation(id, approverName)`); `approveSalesOrder` takes none.
- Finance 16.03 (`components/ar/AccountsReceivableView.tsx`) keeps its own `customerInvoices` and receipts in the Finance store,
  computes VAT with `vatRate = 0.05`, numbers invoices `AR-INV-2026-…` from the array length, and posts nothing to the ledger.
- Numbers use `mockRandom()` (`SO-2026-…`) or array lengths, so they repeat across reloads and are not gap-free.

### 2.2 Server (VERIFIED)

- No customer, sales or receivable table. RLS tables 1 to 35 cover platform, finance and P2P.
- Reusable from T-16 and T-17: `postSystemJournal` / `postReversal`, `posting_events` (exactly-once document postings), control
  accounts (`gl_accounts.control_kind`, today `AP` and `GRIR`, enforced by migration 0013), `approval_requests` with
  `decideApproval`, `number_series` (`SO` and `INV` already seeded for every company), `tax_codes` with output and input
  accounts, `exchange_rates`, the finance settings (FX gain/loss account), `apAccountFor`-style currency resolution,
  `payables.ts` aging and proposal functions in the domain package.
- Demo chart (HOLD-01): 1020 Trade Accounts Receivable, 1025 Allowance for ECL, 2020 Output VAT Payable (5%), revenue 4010,
  4020, 4030, bank 1011. There is no customer-advances (liability) account and no AR account per currency.
- `journal_type` already has `AR_INVOICE` and `RECEIPT`; `AR_INVOICE` is still allowed in manual journals (`MANUAL_JOURNAL_TYPES`).

### 2.3 Gaps against the Wave 3 acceptance criteria (DEVELOPMENT_PLAN)

| Criterion | Today |
| --- | --- |
| AR subledger reconciles to the AR control account | no subledger, no postings; 1020 can be posted by hand |
| Credit-limit holds enforced on the server | no server; the browser books orders over the limit |
| Customer invoices with 5% output VAT | hard-coded 5%, floating point, no tax code, no tax point rule |
| Receipts allocation, AR aging, dunning | single-invoice allocation in the browser, static aging, no dunning |

## 3. Proposed data model (PROPOSED)

Every table carries `tenant_id` and `company_id`, joins the RLS list (tables 36 onward), the grants, `RLS_TABLES`, `rls.test.ts`,
`EXPECTED_TABLES` and the rollback DOWN list, exactly as for tables 20 to 35. Money is `numeric(18,3)` decimal strings; quantities
3 decimals, unit prices 6 (as D-49, pending S-13).

| Table | Purpose | Slice |
| --- | --- | --- |
| `customers` | Code, name (and Arabic), VAT number, CR number, country, currency, payment terms days, credit limit, `credit_hold` flag with reason, who and when, status | T-18a |
| `sales_settings` | Per company: AR control account (default 1020), default revenue account, the credit-check options chosen in S-3 | T-18a |
| `sales_orders`, `sales_order_lines` | DRAFT, SUBMITTED, APPROVED (or ON_CREDIT_HOLD), RELEASED, CLOSED, CANCELLED; lines with description, quantity, UoM, unit price, discount, tax code, revenue account, dimensions, delivered and invoiced counters | T-18a |
| `delivery_notes`, `delivery_note_lines` | DRAFT, POSTED, REVERSED; quantities only, no stock or cost (S-2) | T-18a |
| `customer_invoices`, `customer_invoice_lines` | DRAFT, POSTED, REVERSED, CANCELLED; from deliveries of one order, or direct for services (S-1); tax code per line; number allocated at posting (S-8) | T-18a |
| `ar_open_items` | One per posted invoice (positive) and credit note (negative); due date; amount, base amount, status | T-18a |
| `customer_credit_notes`, `…_lines` | Against a posted invoice, partial or whole; negative open item | T-18d |
| `customer_receipts`, `receipt_allocations` | Receipt against a bank or cash GL account, allocated to open items; unapplied remainder (S-9) | T-18c |
| `sales_quotations`, `…_lines` | With validity, discount and approval; converts into a draft order | T-18e |
| `dunning_runs`, `dunning_letters` | Levels and letters from S-11 | T-18f |
| `leads`, `opportunities`, `activities` | CRM, no ledger effect | T-18g |

`posting_events` is reused with new source types (`DELIVERY_NOTE` if S-2 ever posts, `CUSTOMER_INVOICE`, `CUSTOMER_CREDIT_NOTE`,
`CUSTOMER_RECEIPT`). `control_kind` gains `AR` (and later `CUSTOMER_ADVANCE` if S-9 creates that account).

## 4. Posting rules (PROPOSED rules; accounts DECISION NEEDED)

| Event | Debit | Credit | Rule id |
| --- | --- | --- | --- |
| Delivery note posted | nothing (S-2 recommendation: no stock or COGS before Wave 5) | | none |
| Customer invoice posted | AR control (1020) gross, with customer and due date on the open item | revenue per line (4010/4020/4030 by line), output VAT per tax code (2020) | `O2C-INV-1` |
| Invoice reversed | through `postReversal`, open item REVERSED; refused once anything is allocated to it | | |
| Credit note posted | revenue per line, output VAT | AR control | `O2C-CRN-1` |
| Customer receipt posted | bank or cash GL account (S-9) | AR control for allocated amounts; unapplied cash or advances account for the rest (S-9) | `O2C-RCT-1` |
| Allocation of earlier unapplied cash | unapplied cash account | AR control | `O2C-ALC-1` |
| Write-off (S-17) | bad debt expense or ECL allowance | AR control | DECISION NEEDED |

All through `postSystemJournal` in the document's transaction, exactly once per (source, event) as in T-17. AR control (1020)
becomes a control account: only AR sub-ledger vouchers and their reversals post to it (database guard, as migration 0013 for AP),
and `AR_INVOICE` leaves `MANUAL_JOURNAL_TYPES` (S-6/P-11 analogue, recommended yes).

## 5. Credit limits and holds (PROPOSED rules; values DECISION NEEDED, S-3)

- **Exposure** (recommended): open AR items in base currency (posted invoices less credit notes and allocated receipts) plus the
  uninvoiced value of approved and released sales orders (ordered minus invoiced, at order prices, VAT included). Computed on the
  server from the documents on every check; never stored as "available credit".
- **Where enforced** (recommended): when an order is submitted for approval and again when it is released for delivery; a new
  delivery or invoice against a released order is not re-checked (S-3 may add the invoice).
- **Hold:** an order whose exposure would exceed the limit goes to ON_CREDIT_HOLD and can be released only through an approval
  request (`decideApproval`: same company, a credit-release permission, never the order's creator, within the approver's limit
  measured on the excess or the order total, S-3). A customer-level `credit_hold` flag (manual, or automatic from overdue items,
  S-11) blocks every new order and delivery for that customer.
- **Database backstop:** an order cannot move from ON_CREDIT_HOLD to RELEASED without an approved `approval_requests` row
  (trigger), mirroring the T-17 PO and override guards.

## 6. Isolation, permissions, SoD and audit

- **Isolation (PROPOSED):** as T-09 and T-17: every handler uses the `withRls` handle; new tables join the RLS migration and tests.
- **Roles and actions (DECISION NEEDED, S-6):** recommended a separate `O2C_ROLE_ACTIONS` table, like `P2P_ROLE_ACTIONS`, with
  actions `view`, `customer.manage`, `credit.manage`, `quote.create`, `so.create`, `so.release`, `credit.release`,
  `delivery.post`, `invoice.enter`, `invoice.post`, `receipt.post`, `credit_note.post`, `reverse`; new demo roles `sales_rep`,
  `sales_manager`, `credit_controller`, `dispatcher`, `ar_clerk` with fictional personas in HOLD-01 only.
- **SoD (recommended):** the person who releases a credit hold is not the order's creator; a credit note is posted by someone
  other than its creator (as D-63); the customer master's credit limit is changed only by `credit.manage` holders, audited
  with before and after. Separating who records a receipt from who posted the invoices it settles is not recommended as a hard
  rule (small teams) unless the owner asks for it.
- **Audit:** every change writes `audit_log` in the same transaction (`writeAudit`), as today.

## 7. Oman VAT and precision (DECISION NEEDED with a tax advisor, S-7)

- Output VAT from `tax_codes` per line (VAT-STD 5%, VAT-ZERO for exports, VAT-EXEMPT, VAT-OOS), rounded per line to the baisa,
  never hard-coded (PROPOSED).
- Open for the advisor: tax point (invoice date, delivery date or payment, whichever is first), VAT on customer advances, credit
  note rules and time limits, tax invoice content and simplified invoices, e-invoicing requirements and dates, bad-debt relief.
- The plan does not assume any of these; T-18a uses the invoice date as the posting and tax date only as a changeable default if
  the owner approves it.

## 8. Foreign currency (DECISION NEEDED, S-10)

The T-17f pattern exists (document rate, base amounts, one control account per currency, revaluation by the system journal).
Recommended: OMR-only in T-18a; foreign-currency sales as a later slice T-18h reusing the same rules for AR, with the realised
difference on receipt (rate of receipt date) to the FX gain/loss account.

## 9. Implementation sequence (PROPOSED)

| Slice | Contents | Blocked by |
| --- | --- | --- |
| **T-18a** (first slice, section 10) | Customer master (minimal, one for 06 and 16.03), credit limit and hold, OMR sales order with credit check and hold release approval, delivery note (quantities only), customer invoice from deliveries and direct service invoice, AR posting, open items and due list, AR reconciliation, AR control lock | S-1, S-2, S-3, S-4, S-6, S-7 (defaults only), S-8 |
| T-18b | Web: sales repository with `mock` and `http` (T-08 scope headers), 06.02, 06.06, 06.07 and Finance 16.03 on the API in http mode; mock mode and the public demo unchanged; no `localStorage` in http mode | T-18a, S-15 |
| T-18c | Customer receipts against a bank or cash account, allocation (manual and oldest-first), unapplied cash and advances, AR aging | S-9, S-7 (advances) |
| T-18d | Customer credit notes against posted invoices; returns of delivered quantities (no stock) | S-16, S-7 |
| T-18e | Quotations with pricing, discounts and approval; quote to order | S-5, S-13 |
| T-18f | Dunning levels and letters; automatic credit hold from overdue items; customer statements | S-11 |
| T-18g | CRM on the server: leads, opportunities, activities (no ledger) | S-18 |
| T-18h | Foreign-currency sales and AR per currency | S-10 |
| Not Wave 3 unless the owner says so | Stock issue and COGS on delivery (Wave 5), bank deposits and reconciliation (Wave 4), progress billing and retention receivable (Wave 6, S-14), ECL provisioning (S-12), customer service 06.08, price lists by item (needs the Wave 5 item master), approval chains (B6) | |

## 10. Smallest vertical slice T-18a and acceptance criteria (PROPOSED)

Smallest slice that meets both Wave 3 criteria on the server, in HOLD-01, OMR only:

1. A `customer.manage` holder creates a customer with VAT number, terms and credit limit; duplicates by VAT number per company
   are refused (S-4).
2. A sales rep creates a draft order (lines with tax code and revenue account), submits it; the server computes exposure. Within
   the limit the order is approved (or goes through `decideApproval` if S-5 requires order approval); over the limit it goes to
   ON_CREDIT_HOLD.
3. A credit controller (not the creator) releases the hold through an approval request; the database refuses a release without one.
4. A dispatcher posts a delivery note for part of the order (no over-delivery); quantities only.
5. An AR clerk registers an invoice from posted deliveries (or a direct service invoice on a released order), posts it: the
   journal is Dr 1020, Cr revenue per line, Cr 2020 per tax code, exactly once, with a gap-free invoice number allocated at posting.
6. The open item carries the due date (invoice date plus terms, S-11); the AR reconciliation shows 1020 movements from the
   sub-ledger equal to the open items; a manual journal to 1020 is refused.
7. Reversing the invoice reverses its journal, restores the order's invoiced counter and closes the open item as REVERSED.
8. Every step is audited; company isolation and SoD are tested in the service and in the database.

**Acceptance (PROPOSED):** AR sub-ledger reconciles to 1020 after every step (test); an order over its limit can never reach
RELEASED without an approved release (service and database tests); VAT comes only from tax codes; totals are decimal and match to
the baisa; demo mode unchanged.

## 11. Owner decision checklist (DECISION NEEDED)

| Id | Question | Blocks | Recommendation (PROPOSED) |
| --- | --- | --- | --- |
| S-1 | Revenue recognition: invoice on delivery for goods and on order or milestone for services? Revenue account per line or per customer/category? IFRS 15 timing for multi-element or long contracts | T-18a | Invoice from posted deliveries for goods, direct invoice for services; revenue account per line; contracts stay in Wave 6 |
| S-2 | Delivery before Wave 5: post nothing (quantities only), or post COGS without valuation? | T-18a | Post nothing until Wave 5 |
| S-3 | Credit control: exposure definition; check points (submit, release, invoice); release approval permission and the amount it is measured on (excess or order total); hold on overdue (days, amount) | T-18a | Exposure = open AR + uninvoiced released orders; check at submit and release; release by `credit.release` holder not the creator, measured on the order total; overdue hold in T-18f |
| S-4 | Customer master: per company or tenant-wide; mandatory fields (VAT number for B2B, CR number); duplicate rule; who maintains it; one master for 06 and 16.03 | T-18a | Per company, VAT number unique when given, one master, `customer.manage` |
| S-5 | Approvals: is every sales order approved or only exceptions (credit, discount); quotation and discount thresholds | T-18a, T-18e | Orders approved only on exception in T-18a; quotation thresholds set by the owner in T-18e |
| S-6 | Roles and SoD (section 6); lock AR control 1020 against manual journals (remove `AR_INVOICE` from manual types) | T-18a | Adopt section 6; lock 1020 |
| S-7 | VAT with an advisor: tax point, advances, credit notes, zero-rated exports evidence, tax invoice content, e-invoicing, bad-debt relief | T-18a (codes only), T-18c, T-18d | Use tax codes per line; confirm before real data |
| S-8 | Numbering: series and prefixes for SO, DN, customer invoice, credit note, receipt; yearly reset; invoice numbers allocated only at posting (gap-free) | T-18a | Existing SO and INV series; new DN, SCN, RCPT; allocate invoice and credit note numbers at posting |
| S-9 | Receipts in Wave 3 or Wave 4; which GL accounts may receive (1011, 1015); unapplied cash and customer advances account (a new liability account is needed); allocation order | T-18c | Receipts in Wave 3 against existing bank/cash GL accounts; owner names an advances account; manual allocation with oldest-first suggestion |
| S-10 | Foreign-currency sales: Wave 3 or later; rate date; AR account per currency | T-18h | Later slice reusing T-17f rules |
| S-11 | Payment terms and due-date basis; dunning levels, days and letters; late-payment interest | T-18a (due date), T-18f | Invoice date + customer terms days; levels set by the owner; no interest |
| S-12 | Expected credit loss (IFRS 9) provisioning on 1025 from aging | out of slices | Not in Wave 3 |
| S-13 | Pricing and precision: free-text lines before the item master, discounts per line, rounding per line, price lists | T-18a, T-18e | Free-text lines with revenue account; line discount percent; round per line; price lists after Wave 5 |
| S-14 | Progress billing and retention receivable for construction | Wave 6 | Out of Wave 3 |
| S-15 | Web in http mode: screens outside the slice read-only with a notice (as D-54) and no `localStorage` | T-18b | Same as D-54 |
| S-16 | Credit notes: must reference a posted invoice; partial by quantity or value; return of delivered quantities | T-18d | Against a posted invoice only; quantity or value; returns reverse delivered counters only |
| S-17 | Write-offs and small balances: who, limits, accounts | T-18c | DECISION NEEDED; nothing built until answered |
| S-18 | CRM data on the server: which lead and opportunity fields are needed; retention of personal data of contacts | T-18g | Minimal fields; personal-data retention with the privacy owner |

## 12. Dependencies and risks

| Risk | Mitigation (PROPOSED) |
| --- | --- |
| Two customer and invoice models in the web (06 and 16.03) diverge further | One server document per object; both screens read it in http mode (T-18b) |
| Credit exposure computed differently in browser and server | Server only; the browser shows what the server returns |
| Tax rules assumed without an advisor | Tax codes only; S-7 before real data |
| Gap-free tax invoice numbering versus drafts that are cancelled | Allocate the number at posting (S-8) |
| Stock and COGS absent until Wave 5 misstates margin | S-2; margin reports stay out of Wave 3 |
| Receipts before Wave 4 bank reconciliation | Post to bank GL accounts; Wave 4 reconciles them |
| Permissions still global, not per module | Separate `O2C_ROLE_ACTIONS`, as P2P; module-scoped permissions remain an open platform item |
| Migrations not applied to any hosted database | Unchanged rule: nothing applied without owner approval |

## 13. Governance corrections (applied 2026-12-15 with the approval of T-18a)

The task register [04](../governance/04-phases-and-task-tracking.md) says "Status is as of `main` at `f5cef7b`" and lists T-17f and
T-17g as built on a branch; PR #25 merged both (`main` at `6e24006`). Proposed text, to be applied with the owner's approval of
this plan:

| Row | Says | `main` shows | Proposed text |
| --- | --- | --- | --- |
| Header | `f5cef7b` | `6e24006` | update the commit |
| C module waves | "T-17f (foreign currency) and T-17g (AP aging, payment proposal) built" | merged, PR #25 | "Wave 2 merged (T-17a to T-17g, PRs #19 to #25)" |
| T-17 | "**T-17f built** on branch … **T-17g built** on the same branch" | merged, PR #25 | "**T-17f and T-17g merged** (PR #25)" |
| T-18 to T-25 | "Not started" | assessment in this ADR | "T-18 assessed (ADR 0007, awaiting approval); T-19 to T-25 not started" |

## 14. Unrelated issues found (reported, not fixed)

- Branch `feature/t16a-domain-posting-rules` is still on the remote although T-16a merged (PR #17).
- Permissions are global per role, not per module (open since T-17).
- The local e2e run cannot reach `images.unsplash.com` (demo avatars); CI is unaffected.

## 15. T-18a: what was built (2026-12-15, defaults D-89 to D-99)

Answers applied as defaults (each **Owner may change** in the [owner decisions register](../governance/09-owner-decisions-register.md)):
S-1 → D-89, S-4 → D-90, S-3 → D-91, S-5 → D-92, S-2 → D-93, S-6 → D-94 and D-95, S-7 → D-96 (to confirm with a tax advisor),
S-13 → D-97, S-8 → D-98, S-10 and S-11 → D-99. Everything else in section 11 stays open.

- **Domain** (`packages/domain/src/o2c.ts`): `O2C_ROLE_ACTIONS` and `canO2C`, `salesLineAmounts` (per-line rounding),
  `creditCheck` (exposure and reasons), `customerInvoicePostingLines` (rule `O2C-INV-1`). `CONTROL_KINDS` gains `AR`;
  `AR_INVOICE` leaves `MANUAL_JOURNAL_TYPES`; `credit_controller` gets VIEW and APPROVE in the role catalogue.
- **Database**: migration 0022 (tables `customers`, `sales_settings`, `sales_orders`, `sales_order_lines`, `delivery_notes`,
  `delivery_note_lines`, `customer_invoices`, `customer_invoice_lines`, `ar_open_items`, RLS tables 36 to 44; `control_kind` value
  `AR`; CHECKs: no over-delivery, no over-invoicing, goods invoiced only up to delivered, a draft invoice has no number) and 0023
  (RLS, column grants, guards: order lifecycle and the credit-release backstop, lines frozen after DRAFT and counters moving only on
  a released order, posted deliveries and invoices immutable, invoice number set once at posting, open items immutable, AR control
  lines only from AR_INVOICE vouchers or reversals). Rollback scripts in `apps/api/rollback/`.
- **API** (`apps/api/src/o2c/`, `routes/o2c.ts`): `/v1/customers` (and `/:id/credit` to change or read credit), `/v1/sales/orders`
  (submit, release, approve-credit, reject-credit, cancel, close), `/v1/sales/deliveries` (post, reverse, cancel),
  `/v1/receivables/invoices` (post, reverse, cancel), `/v1/receivables/open-items`, `/v1/receivables/reconciliation`. Credit
  releases use their own routes; `/v1/approvals` refuses the `sales_order_credit_release` type.
- **Seed**: 1020 marked AR, sales settings, DN series, three fictional customers, four fictional personas (HOLD-01 only).
- **Tests**: `apps/api/src/o2c.test.ts` (reconciliation after every step, hold never released without an approved release in the
  service and the database, SoD, self-approval and limits, company isolation, manual journal to 1020 refused, VAT from tax codes,
  gap-free numbering, reversal, immutability) and `packages/domain/src/o2c.test.ts`.
- **Not built**: the web (T-18b; demo and mock mode unchanged), receipts and allocation, credit notes, quotations, dunning, CRM,
  foreign currency (T-18c to T-18h).

## 16. T-18b: what was built (2026-12-15, default D-100)

- **Repository** (`src/modules/sales-crm/services/salesRepository.ts`): `mock` (no server) and `http` (`O2CApi`: load, customers and
  credit, orders with submit, release, credit release or rejection, cancel and close, deliveries and invoices with post, reverse and
  cancel, the AR sub-ledger); every call sends the T-08 scope headers, and every POST an idempotency key. Types in `types/o2cApi.ts`.
- **Store** (`salesCrmStore.tsx`): takes `companyId` and a repository; with the API it reads and writes no `localStorage`, loads the
  server documents for the active company (empty while loading, reloaded on a company switch), runs each action on the server and
  reloads, and every demo action refuses with `DEMO_READ_ONLY_MESSAGE` (an action that returns a document returns none).
- **Screens** (`components/server/`): 06.02 customers (create, exposure from the server, credit limit and hold with a reason),
  06.06 sales orders (draft with lines, VAT codes and revenue accounts from Finance, submit with the server's credit check, release,
  release or reject a credit hold, cancel, close), 06.07 delivery notes and customer invoices (from a released order, quantities
  capped at what is open; post, reverse, cancel; drafts have no number) and the AR sub-ledger with its reconciliation, which Finance
  16.03 also shows. The runner shows which screens are on the server; the other Sales screens are demo data, read-only.
- **Tests**: `src/test/salesRepository.test.tsx`. Demo mode and the public site are unchanged.

## 17. T-18c: what was built (2026-12-15, defaults D-101 to D-105)

- **Domain** (`packages/domain/src/o2c.ts`): actions `receipt.enter` and `receipt.post` (AR clerk, finance manager);
  `customerReceiptPostingLines` (rule `O2C-RCPT-1`, the ID proposed as `O2C-RCT-1` in section 6: Dr bank or cash, Cr AR control);
  `allocateOldestFirst` and `allocationErrors` (D-103); `ageReceivables` (D-104, the D-85 buckets with unallocated cash apart).
  AR control now accepts `AR_INVOICE` and `RECEIPT` vouchers (`CONTROL_VOUCHER_TYPES`); a manual journal still cannot touch it.
- **Database** (migrations 0024-0025, rollbacks in `apps/api/rollback/`; RLS tables 45-46): `customer_receipts` (number only once
  posted; amount and allocated amount checked), `receipt_allocations` (released, never deleted) and `ar_open_items.settled_amount`.
  Triggers keep the settled amount equal to the allocations in force, close an item exactly when it is fully settled, refuse
  reversing a settled item, allow an allocation only from a posted receipt to an open item of the same customer and company, keep a
  posted receipt unchanged except by allocation or reversal, and check the receiving account. The proposed `O2C-ALC-1` journal is
  not needed: unallocated cash stays in AR control (D-102), so allocation posts nothing.
- **API** (`apps/api/src/o2c/receipts.ts`, routes in `routes/o2c.ts`): `GET/POST /v1/receivables/receipts`, `GET /:id`,
  `POST /:id/post|allocate|reverse|cancel`, `GET /v1/receivables/aging`. The reconciliation now counts receipt journals and compares
  them with open balances less unallocated cash; credit exposure counts only what is still open on invoices.
- **Web**: receipts (new, post, allocate oldest first or by hand, reverse, cancel) and the aging table on Sales 06.07 and Finance
  16.03; open items show settled and open amounts. Tests: `apps/api/src/o2cReceipts.test.ts`, `src/test/salesRepository.test.tsx`.

## 18. T-18d: what was built (2026-12-15, defaults D-106 to D-110)

- **Domain**: actions `credit_note.enter` and `credit_note.post` (D-109); `customerCreditNotePostingLines` (rule `O2C-CRN-1`, the
  mirror of `O2C-INV-1`).
- **Database** (migrations 0026-0027, rollbacks; RLS tables 47-48): `customer_credit_notes` and `customer_credit_note_lines`;
  `receipt_allocations` now records applications from a receipt or a credit note (exactly one). The section 5 proposal of a
  negative AR open item per credit note is replaced by this: the credit note settles open items like a receipt (D-107), so one
  rule keeps every item's settled amount equal to its allocations. Triggers refuse a credit note on an unposted invoice or another
  customer, crediting an invoice line above its quantity at posting, changing posted notes or their lines, deleting them, and
  returning a service.
- **API** (`apps/api/src/o2c/creditNotes.ts`): `GET/POST /v1/receivables/credit-notes`, `GET /:id`, `POST /:id/post|allocate|
  reverse|cancel`. Invoices with posted credit notes refuse reversal; the reconciliation and aging count unapplied credit notes.
- **Web**: credit notes (new against a posted invoice with quantities and "returned", post, apply oldest first, reverse, cancel) on
  Sales 06.07 and Finance 16.03. Tests: `apps/api/src/o2cCreditNotes.test.ts`, `src/test/salesRepository.test.tsx`.

## 19. T-18e: what was built (2026-12-15, defaults D-111 to D-115)

- **Domain**: actions `quote.create` and `quote.approve` (D-115); `quotationValidityErrors`, `quotationExpired`, `maxDiscountPercent`
  (D-111, D-112).
- **Database** (migrations 0028-0029, rollbacks; RLS tables 49-50): `sales_quotations` and `sales_quotation_lines`. CHECK
  constraints keep the validity within 90 days and tie CONVERTED to the order it became. Triggers refuse moves outside DRAFT ->
  SUBMITTED -> APPROVED -> CONVERTED (or back to DRAFT, or CANCELLED), changes to amounts, dates or lines after the draft,
  APPROVED without an approved `sales_quotation` request for the gross decided by someone else, and conversion into an order of
  another company or customer, or dated after the last valid day.
- **API** (`apps/api/src/o2c/quotations.ts`): `GET/POST /v1/sales/quotations`, `GET/PATCH /:id`, `POST /:id/submit|approve|reject|
  convert|cancel`. Conversion uses the order service, so the order is priced and checked like any other.
- **Web**: Sales 06.05 renders `ServerQuotationsView` in http mode (new quotation with validity, submit, approve, reject, convert,
  cancel; expired quotations are marked and cannot be converted). Tests: `apps/api/src/o2cQuotations.test.ts`,
  `src/test/salesRepository.test.tsx`.

## 20. T-18f: what was built (2026-12-15, defaults D-116 to D-119)

- **Domain**: action `dunning.run` (D-117); `dunningLevel`, `dunningLetters`, `DUNNING_HOLD_DAYS`, `customerStatement`; the credit check
  takes `oldestOverdueDays` and fails past 60 days (D-118).
- **Database** (migrations 0030-0031, rollbacks; RLS tables 51-52): `dunning_runs` and `dunning_letters`, insert-only for the
  application role, with triggers refusing every UPDATE and DELETE and a letter for another company's run or customer.
- **API** (`apps/api/src/o2c/dunning.ts`): `GET/POST /v1/receivables/dunning-runs`, `GET /:id`, `GET /v1/customers/:id/statement?from=
  &to=`; `/v1/customers/:id/credit` adds `oldestOverdueDays` and `overdueHold`; order submission and release use the overdue rule.
- **Web**: Sales 06.07 and Finance 16.03 show the dunning runs and letters by level, a "Run dunning" action and a customer statement;
  the customer credit panel (06.02) shows the oldest overdue days. Tests: `apps/api/src/o2cDunning.test.ts`,
  `src/test/salesRepository.test.tsx`.

## 21. T-18g: what was built (2026-12-15, defaults D-120 to D-123)

- **Domain** (`packages/domain/src/crm.ts`): actions `crm.manage` and `crm.supervise` (D-123); `leadMoveErrors`, `opportunityMoveErrors`,
  `probabilityErrors`, `pipelineByStage` (weighted amount = amount × probability, rounded per opportunity) (D-121).
- **Database** (migrations 0032-0033, rollbacks; RLS tables 53-55): `crm_leads`, `crm_opportunities`, `crm_activities`. CHECK
  constraints tie CONVERTED to its opportunity, WON to a customer, LOST and DISQUALIFIED to a reason and closed stages to a closing
  date. Triggers refuse moves outside the lifecycle, any change to a converted or disqualified lead, a won or lost opportunity or a
  completed activity, an opportunity from a lead that is not qualified, a changed lead link, and links to another company's
  customer, quotation, lead or opportunity. No DELETE grant (D-122). Number series LEAD and OPP.
- **API** (`apps/api/src/o2c/crm.ts`, `routes/crm.ts`): `GET/POST /v1/crm/leads`, `GET/PATCH /:id`, `POST /:id/qualify|disqualify|convert`;
  `GET/POST /v1/crm/opportunities`, `GET/PATCH /:id`, `POST /:id/win|lose`; `GET /v1/crm/pipeline`; `GET/POST /v1/crm/activities`,
  `POST /:id/complete`. Audit rows carry a lead's contact details only as "(recorded)" (D-122).
- **Web**: Sales 06.01, 06.03 and 06.04 render `ServerCrmViews` in http mode (leads with qualify, convert and disqualify;
  opportunities with the pipeline by stage, stage moves, won and lost; activities with open and overdue marks and completion).
  Demo mode is unchanged. Tests: `apps/api/src/crm.test.ts`, `src/test/salesRepository.test.tsx`.
- **Still open**: retention and erasure of contacts' personal data (S-18, privacy owner); owner reassignment; lead scoring on the
  server.

## 22. T-18h: what was built (2026-12-15, defaults D-124 to D-128)

- **Domain**: `foreignCustomerInvoicePostingLines` (`o2c.ts`): Dr AR in the currency at the invoice rate, Cr revenue and VAT
  converted, conversion rounding to the FX account (D-126); `systemRevaluation` accepts AR as well as AP control accounts (D-128).
- **Database** (migrations 0034-0035, rollbacks; no new table): `exchange_rate` and `base_gross_total` on `sales_orders` and
  `sales_quotations`, `exchange_rate` and `base_gross` on `customer_invoices`. Triggers: a sales document is in its customer's
  currency, at rate 1 in the base currency, with a positive rate and a base gross in a foreign one, and its rate is fixed after the
  draft; receipts and credit notes only in the base currency for base-currency customers (D-127); open items carry the invoice's
  base gross; quotation and credit-release approvals are for the base gross; the FXR revaluation may post base-only lines to an
  AR account kept in a foreign currency.
- **API**: `POST /v1/customers` takes `currency` (D-124); orders, quotations and invoices return `exchangeRate` and the base gross;
  credit exposure and approvals in the base currency (D-125); invoices post to the AR account of their currency (D-126);
  receipts, credit notes and statements refuse foreign customers and dunning leaves them out (D-127); `GET
  /v1/receivables/reconciliation` adds `accountCodes` and `byCurrency` (D-128). Demo account 1021 (USD, AR control) in HOLD-01.
- **Web**: currency on customer creation and in the customer list (credit limits shown in OMR); orders, quotations and invoices
  show the OMR equivalent and rate; the AR sub-ledger shows booked OMR amounts and the per-currency reconciliation.
  Tests: `apps/api/src/o2cForeign.test.ts`, `src/test/salesRepository.test.tsx`.
- **Still open**: realised exchange differences on receipts and credit notes in a foreign currency (S-10 remainder); statements
  and dunning letters in the customer's currency; write-offs (S-17, DECISION NEEDED).
