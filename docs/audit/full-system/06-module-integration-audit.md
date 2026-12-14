# 06 — Module Integration Audit

Audit date: 2026-12-14.

## 1. Method and headline result

A resolver walked all 243 TypeScript files under `src/modules`, resolved every relative and `@/` import, and recorded any import that crosses from one module folder into another (command C-17, report 15). Result: **0 cross-module edges.** In addition: no store reads another module's store (searched for each store hook outside its module), no module imports another module's data, the only HTTP-capable code is the Finance repository seam (default `mock`), and the backend (`apps/api`) is not called by any module.

A navigation link between modules is **not** counted as integration, as required by the brief.

## 2. Integration matrix

For every flow: the required business event, what exists, and the status. "Intra-module" means the flow exists inside one module's UI and in-memory store only.

| # | Source → Destination | Required business event / data flow | Actual implementation | Test evidence | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Procurement → Inventory | Goods receipt increases stock | GRN screen updates Procurement's own data only | None | **Not implemented** |
| 2 | Procurement → Accounts Payable (Finance) | Approved/matched supplier invoice posts to AP and GL | Finance has `postSupplierInvoiceToGL` for invoices created inside Finance; Procurement does not call it | None | **Not implemented** (intra-module in Finance) |
| 3 | Sales → Inventory | Delivery issues stock, reserves stock for orders | Delivery notes inside Sales only | None | **Not implemented** |
| 4 | Sales → Accounts Receivable (Finance) | Invoice creates a receivable and revenue posting | Sales AR invoices stored in Sales; Finance has separate customer invoices | None | **Not implemented** |
| 5 | Banking → Financial Accounting | Bank movements and payments post to the GL; reconciliation against GL | Banking has its own accounts/transactions; Finance has separate `bankAccounts` | None | **Not implemented** (two unrelated bank datasets) |
| 6 | HR → Payroll → Finance | Payroll run posts salary, WPS, EOSB accruals | HR screens only; no payroll posting | None | **Not implemented** |
| 7 | Projects → Job costing → Finance | Project costs and billing post to GL and AR | Project costs held in Projects | None | **Not implemented** |
| 8 | Assets → Finance | Acquisition, depreciation, disposal post to GL | Assets keeps its own register; Finance keeps a separate fixed-asset list with its own `runDepreciationPosting` | None | **Not implemented** (duplicate data) |
| 9 | Budgeting → Financial reporting | Actuals vs budget; commitment control | Budgeting uses its own figures | None | **Not implemented** |
| 10 | Manufacturing → Inventory | Material issue, finished-goods receipt, WIP | Work orders update Manufacturing state only | None | **Not implemented** |
| 11 | SCM → Procurement | Demand and supply plans create requisitions/POs | Separate datasets | None | **Not implemented** |
| 12 | Construction → Project costing / Finance | IPC, variations and costs flow to Projects and AR | Construction data only | None | **Not implemented** |
| 13 | Compliance → Audit sources | SoD and controls evaluated on real roles and postings | Compliance uses sample data | None | **Not implemented** |
| 14 | Business Intelligence ← all modules | Reports read from source modules | `mockDataProviders` inside BI | None | **Not implemented** |
| 15 | System Management → all modules | Company, users, roles, periods, numbering apply everywhere | Company/branch selector feeds the dashboard only; no module reads SM data | None | **Not implemented** |

**Counts:** 15 integration flows required by the brief; implemented 0; partially implemented 0; not implemented 15.

## 3. Why the matrix is all "not implemented"

The architecture deliberately kept each module's store independent (`CLAUDE.md`: "there is no shared global store"), and the plan schedules integration into the Phase C waves, after the backend exists (F-006). The audit therefore reports the status as it is, not as a defect of intent.

## 4. Duplicated master data (consequence)

The same business objects exist several times with no link: bank accounts (Banking vs Finance), fixed assets (Assets vs Finance), customers (Sales vs Finance receivables), suppliers (Procurement vs Finance payables), projects (Projects vs Construction), employees (HR vs Administration). Introducing the shared master data from System Management is a prerequisite to any integration (roadmap T-13 and T-26).

## 5. How to verify later

Each flow becomes a test in a new `integration/` suite that posts the source document through the API and asserts the destination state in one transaction (for example, a goods receipt creates one stock movement and one balanced accrual voucher, and rolls back both on failure). Roadmap tasks T-16 to T-26 define the order.
