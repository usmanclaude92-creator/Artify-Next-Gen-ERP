# 04 — ERP Hierarchy Coverage

Audit date: 2026-12-14.

## 1. Source and limitation

The authoritative `Comprehensive_ERP_Module_Hierarchy-1.md` was **not found** in the repository, any branch, or git history. The hierarchy below is the one the application actually ships (`src/navigation/data/modules_01_05.ts`, `modules_06_10.ts`, `modules_11_17.ts`). The 17 Level-1 names and their numbering **match the 17 modules named in the audit brief exactly**. Level 2–4 names could not be compared with the original document; they are checked here for internal consistency and for what the application does with them. Please supply the original file to complete the comparison.

## 2. Expected versus implemented (against the shipped hierarchy)

| Level | Items | Route resolves to itself | Renders without error | Renders an error panel | Screen distinct from its parent | Same screen as parent (≥90% similar) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| L1 Module | 17 | 17 | 17 | 0 | n/a | n/a |
| L2 Functional area | 124 | 124 | 124 | 0 | n/a (areas are distinct from each other: 0 duplicates) | n/a |
| L3 Process | 129 | 129 | 129 | 0 | 14 | 115 |
| L4 Transaction | 525 | 525 | 522 | 3 | 109 | 416 |
| **Total** | **795** | **795** | **792** | **3** | | |

Structure checks (all pass): 0 duplicate ids or codes; every child code is prefixed by its parent code; every item's route round-trips through `routeToPath`/`pathToRoute`. The hierarchy is shallow at L3: 124 areas contain 129 processes (almost one process per area); the L4 mix is 225 transactions, 122 reports, 99 configuration items, 63 master-data items and 16 workflows.

## 3. What "implemented" means here (and what it does not)

A route that renders does **not** prove a business function. Evidence tiers used:

| Tier | Meaning | Items |
| --- | --- | ---: |
| A | Distinct dedicated screen verified at runtime (L4: unlike its parent; L1–L3: substantive content) | 320 |
| B | Served by the parent area screen; the item's name is found in the module's UI source (exact 304 / most words 218 of 525 L4 items), so the function is *labelled* in the UI, but its behaviour is not individually verified | 469 |
| C | Name only partly found in UI source | 3 |
| D | Crashes at runtime | 3 |
| E | Verified end to end on a server with persistence, authorisation and audit | **0** |

Placeholder screens presented as features: the generic `PlaceholderPageView` is never reached (all 17 modules have runners); one L4 page contains placeholder wording (03.05.01.04 Task Completion). UI-without-backend: all 795. Backend-without-UI: companies and audit-log endpoints (no screen calls them).

## 4. Per-module coverage

| Module | L2 | L3 | L4 | L4 distinct screen (<90% similar to parent) | L4 same as parent | L4 name exact in UI | L4 name mostly in UI | Crashes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| System Management | 10 | 15 | 70 | 43 | 27 | 39 | 31 | 0 |
| Business Intelligence & Reporting | 7 | 7 | 29 | 21 | 8 | 12 | 16 | 0 |
| Administration & General Business Management | 8 | 8 | 32 | 16 | 16 | 9 | 22 | 0 |
| Banking & Treasury Management | 7 | 7 | 29 | 0 | 29 | 18 | 11 | 0 |
| Procurement & Purchasing | 9 | 9 | 30 | 0 | 30 | 10 | 20 | 0 |
| Sales & CRM | 8 | 8 | 32 | 7 | 25 | 21 | 11 | 0 |
| Inventory & Warehouse Management | 7 | 7 | 28 | 0 | 28 | 19 | 9 | 0 |
| Manufacturing / Production | 6 | 6 | 24 | 0 | 24 | 18 | 6 | 0 |
| Human Resources (HR) | 7 | 7 | 29 | 22 | 7 | 20 | 9 | 3 |
| Project Management & Job Costing | 6 | 6 | 25 | 0 | 25 | 13 | 12 | 0 |
| Budgeting & Financial Planning | 5 | 5 | 19 | 0 | 19 | 16 | 3 | 0 |
| Supply Chain Management (SCM) | 6 | 6 | 21 | 0 | 21 | 12 | 9 | 0 |
| Asset Management | 6 | 6 | 25 | 0 | 25 | 15 | 10 | 0 |
| Quality Management (QMS) | 6 | 6 | 22 | 0 | 22 | 11 | 11 | 0 |
| Construction / Contract Management | 8 | 8 | 32 | 0 | 32 | 23 | 9 | 0 |
| Financial Accounting & Reporting | 10 | 10 | 46 | 0 | 46 | 30 | 16 | 0 |
| Compliance, Risk & Audit | 8 | 8 | 32 | 0 | 32 | 18 | 13 | 0 |

"Distinct" in this table means less than 90% word-shingle similarity to the parent screen, the same threshold as section 2 (109 in total). Items 50–90% similar are variants of the parent (for example the same screen with a different tab selected); the strict test used for evidence tier A in section 3 is under 50%.

Reading: in System Management, HR, Business Intelligence and Administration most L4 routes open a specific tab or view, and in Sales & CRM 7 of 32 do; in the other 12 modules (Banking, Procurement, Inventory, Manufacturing, Projects, Budgeting, SCM, Assets, Quality, Construction, Finance, Compliance) **no L4 route has its own screen: each opens the same screen as its area** (the tab is not selected from the URL). Deep-linking to a specific transaction therefore does not work in those modules, although the function is reachable by clicking tabs inside the area screen (a sweep of 120 tab bars / 430 tabs found crashes only in HR).

## 5. Findings from this comparison

- **H-1 (P1)** HR L4 09.07.01.03, 09.07.01.04, 09.07.01.05 crash (report 12 F-007).
- **H-2 (P2)** 416 of 525 L4 routes and 115 of 129 L3 routes render the parent screen (F-013).
- **H-3 (P3)** L3 level is nearly 1:1 with L2; if the original hierarchy has more L3 sub-functions per area they are missing here, which cannot be determined without the original file.
- **H-4 (P3)** One placeholder wording on 03.05.01.04.

## 6. Full Level-4 register (525 items)

Columns: **Screen** = D distinct dedicated screen, P same as parent area screen, X crashes; **Name evidence** = how fully the item name appears in the module's UI source.

| Code | Name | Type | Screen | Name evidence |
| --- | --- | --- | --- | --- |
| 01.01.01.01 | Company Creation | master | P | exact |
| 01.01.01.02 | Company Profile | master | P | exact |
| 01.01.01.03 | Company Information | master | P | exact |
| 01.01.01.04 | Company Logo & Branding | configuration | D | strong |
| 01.01.01.05 | Company Parameters | configuration | P | strong |
| 01.01.02.01 | Branch Creation | master | P | exact |
| 01.01.02.02 | Location Creation | configuration | D | exact |
| 01.01.02.03 | Site Creation | configuration | D | exact |
| 01.01.02.04 | Branch/Location Assignment | configuration | D | exact |
| 01.01.03.01 | Department Setup | configuration | P | exact |
| 01.01.03.02 | Division Setup | configuration | D | exact |
| 01.01.03.03 | Section Setup | configuration | D | exact |
| 01.01.03.04 | Reporting Structure | configuration | D | exact |
| 01.01.04.01 | Fiscal Year Creation | configuration | P | exact |
| 01.01.04.02 | Fiscal Year Opening | transaction | D | exact |
| 01.01.04.03 | Fiscal Year Closing | transaction | D | exact |
| 01.01.04.04 | Year-End Configuration | configuration | P | exact |
| 01.01.05.01 | Period Creation | configuration | P | exact |
| 01.01.05.02 | Period Opening | transaction | P | exact |
| 01.01.05.03 | Period Closing | transaction | D | exact |
| 01.01.05.04 | Period Locking | transaction | D | exact |
| 01.01.06.01 | Group Entity Creation | master | P | exact |
| 01.01.06.02 | Subsidiary & Member Mapping | configuration | P | exact |
| 01.01.06.03 | Multi-Tier Organogram Tree | configuration | P | exact |
| 01.01.06.04 | Consolidation & Ownership Rules | configuration | P | exact |
| 01.02.01.01 | User Management | master | P | strong |
| 01.02.01.02 | Roles & Permissions | configuration | D | strong |
| 01.02.01.03 | User Groups | configuration | D | strong |
| 01.02.01.04 | Segregation of Duties | configuration | D | exact |
| 01.02.01.05 | Access Restrictions | configuration | D | exact |
| 01.03.01.01 | Approval Workflows | workflow | P | exact |
| 01.03.01.02 | Approval Matrix | workflow | D | exact |
| 01.03.01.03 | Delegation of Authority | workflow | D | exact |
| 01.03.01.04 | Approval Limits | configuration | D | strong |
| 01.03.01.05 | Escalation Rules | configuration | D | exact |
| 01.04.01.01 | Fiscal Year | configuration | P | exact |
| 01.04.01.02 | Posting Periods | configuration | P | exact |
| 01.04.01.03 | Document Numbering | configuration | D | exact |
| 01.04.01.04 | Posting Controls | configuration | D | exact |
| 01.04.01.05 | Period Lock / Unlock | transaction | D | strong |
| 01.05.01.01 | Master Data Definitions | configuration | P | strong |
| 01.05.01.02 | Master Data Governance | configuration | P | exact |
| 01.05.01.03 | Duplicate Controls | configuration | D | strong |
| 01.05.01.04 | Data Validation | configuration | D | strong |
| 01.05.01.05 | Master Data Approval | workflow | D | strong |
| 01.06.01.01 | Email Notifications | configuration | D | strong |
| 01.06.01.02 | In-App Notifications | configuration | D | strong |
| 01.06.01.03 | Approval Alerts | workflow | D | strong |
| 01.06.01.04 | Due Date Alerts | configuration | D | strong |
| 01.06.01.05 | Exception Alerts | configuration | D | strong |
| 01.07.01.01 | Audit Trail | report | P | exact |
| 01.07.01.02 | User Activity Logs | report | P | strong |
| 01.07.01.03 | Login History | report | D | exact |
| 01.07.01.04 | Record Change History | report | P | strong |
| 01.07.01.05 | Transaction History | report | P | strong |
| 01.08.01.01 | API Management | configuration | D | strong |
| 01.08.01.02 | External System Integration | configuration | P | strong |
| 01.08.01.03 | Banking Integration | configuration | P | strong |
| 01.08.01.04 | Tax / Government Integration | configuration | P | strong |
| 01.08.01.05 | Integration Logs | report | D | strong |
| 01.09.01.01 | Database Backup | transaction | P | strong |
| 01.09.01.02 | Scheduled Backup | configuration | D | strong |
| 01.09.01.03 | Restore Management | transaction | P | strong |
| 01.09.01.04 | Disaster Recovery | configuration | D | exact |
| 01.09.01.05 | Recovery Logs | report | D | strong |
| 01.10.01.01 | Security Policies | configuration | P | exact |
| 01.10.01.02 | Password Policies | configuration | D | strong |
| 01.10.01.03 | Authentication | configuration | P | exact |
| 01.10.01.04 | Session Management | transaction | D | strong |
| 01.10.01.05 | Security Logs | report | D | strong |
| 02.01.01.01 | Executive Dashboard | report | P | exact |
| 02.01.01.02 | Management Dashboard | report | D | exact |
| 02.01.01.03 | Department Dashboard | report | D | strong |
| 02.01.01.04 | Operational Dashboard | report | D | strong |
| 02.02.01.01 | KPI Definition | configuration | P | exact |
| 02.02.01.02 | KPI Targets | configuration | D | strong |
| 02.02.01.03 | KPI Monitoring | report | D | exact |
| 02.02.01.04 | KPI Scorecards | report | D | strong |
| 02.03.01.01 | Profit & Loss | report | P | exact |
| 02.03.01.02 | Balance Sheet | report | D | exact |
| 02.03.01.03 | Cash Flow | report | D | exact |
| 02.03.01.04 | Financial Analysis | report | D | exact |
| 02.04.01.01 | Sales Reports | report | P | strong |
| 02.04.01.02 | Purchase Reports | report | D | strong |
| 02.04.01.03 | Inventory Reports | report | D | strong |
| 02.04.01.04 | HR Reports | report | D | strong |
| 02.04.01.05 | Project Reports | report | D | strong |
| 02.05.01.01 | Profitability Analysis | report | P | exact |
| 02.05.01.02 | Cost Analysis | report | D | strong |
| 02.05.01.03 | Customer Analytics | report | D | exact |
| 02.05.01.04 | Supplier Analytics | report | D | exact |
| 02.06.01.01 | Budget vs Actual | report | P | exact |
| 02.06.01.02 | Customer Aging | report | D | strong |
| 02.06.01.03 | Supplier Aging | report | D | strong |
| 02.06.01.04 | Variance Analysis | report | D | strong |
| 02.07.01.01 | Custom Report Builder | configuration | P | strong |
| 02.07.01.02 | Drill-Down Reports | report | P | weak |
| 02.07.01.03 | Scheduled Reports | configuration | D | strong |
| 02.07.01.04 | Export & Distribution | transaction | D | strong |
| 03.01.01.01 | General Administration | master | P | strong |
| 03.01.01.02 | Office Services | transaction | D | exact |
| 03.01.01.03 | Stationery Management | transaction | D | exact |
| 03.01.01.04 | Facility Requests | transaction | D | strong |
| 03.02.01.01 | Incoming Correspondence | transaction | P | strong |
| 03.02.01.02 | Outgoing Correspondence | transaction | P | strong |
| 03.02.01.03 | Internal Correspondence | transaction | P | strong |
| 03.02.01.04 | Correspondence Tracking | report | P | strong |
| 03.03.01.01 | Document Registration | transaction | P | strong |
| 03.03.01.02 | Document Control | configuration | P | exact |
| 03.03.01.03 | Document Versioning | transaction | P | strong |
| 03.03.01.04 | Document Archiving | configuration | P | strong |
| 03.04.01.01 | Employee Requests | transaction | P | strong |
| 03.04.01.02 | Department Requests | transaction | P | strong |
| 03.04.01.03 | Administrative Requests | transaction | P | strong |
| 03.04.01.04 | Request Approvals | workflow | P | strong |
| 03.05.01.01 | Task Creation | transaction | P | strong |
| 03.05.01.02 | Task Assignment | transaction | P | strong |
| 03.05.01.03 | Task Tracking | report | P | strong |
| 03.05.01.04 | Task Completion | transaction | D | strong |
| 03.06.01.01 | Meeting Scheduling | transaction | P | strong |
| 03.06.01.02 | Participants | transaction | P | exact |
| 03.06.01.03 | Agenda | transaction | P | exact |
| 03.06.01.04 | Minutes & Actions | transaction | P | exact |
| 03.07.01.01 | Travel Requests | transaction | P | exact |
| 03.07.01.02 | Travel Approvals | workflow | P | strong |
| 03.07.01.03 | Vehicle Requests | transaction | D | strong |
| 03.07.01.04 | Transportation Management | transaction | D | strong |
| 03.08.01.01 | Service Requests | transaction | P | exact |
| 03.08.01.02 | Vendor Service Management | master | P | strong |
| 03.08.01.03 | Office Assets | master | D | exact |
| 03.08.01.04 | Administrative Reporting | report | P | weak |
| 04.01.01.01 | Bank Master | master | P | exact |
| 04.01.01.02 | Bank Accounts | master | P | exact |
| 04.01.01.03 | Bank Account Signatories | master | P | strong |
| 04.01.01.04 | Bank Limits | configuration | P | exact |
| 04.02.01.01 | Cash Accounts | master | P | exact |
| 04.02.01.02 | Cash Receipts | transaction | P | exact |
| 04.02.01.03 | Cash Payments | transaction | P | exact |
| 04.02.01.04 | Cash Position | report | P | exact |
| 04.03.01.01 | Bank Payments | transaction | P | strong |
| 04.03.01.02 | Cheque Payments | transaction | P | strong |
| 04.03.01.03 | Electronic Payments | transaction | P | exact |
| 04.03.01.04 | Payment Approvals | workflow | P | exact |
| 04.04.01.01 | Customer Receipts | transaction | P | exact |
| 04.04.01.02 | Other Receipts | transaction | P | exact |
| 04.04.01.03 | Deposits | transaction | P | exact |
| 04.04.01.04 | Receipt Allocation | transaction | P | exact |
| 04.05.01.01 | Bank Statement Import | transaction | P | strong |
| 04.05.01.02 | Automatic Matching | transaction | P | strong |
| 04.05.01.03 | Manual Reconciliation | transaction | P | strong |
| 04.05.01.04 | Reconciliation Adjustments | transaction | P | exact |
| 04.06.01.01 | Petty Cash Accounts | master | P | strong |
| 04.06.01.02 | Petty Cash Advances | transaction | P | strong |
| 04.06.01.03 | Petty Cash Expenses | transaction | P | strong |
| 04.06.01.04 | Petty Cash Reconciliation | transaction | P | strong |
| 04.07.01.01 | Cash Flow Forecast | report | P | exact |
| 04.07.01.02 | Treasury Position | report | P | exact |
| 04.07.01.03 | Bank Facilities | master | P | strong |
| 04.07.01.04 | Bank Charges | transaction | P | exact |
| 04.07.01.05 | Post-Dated Cheques | transaction | P | exact |
| 05.01.01.01 | Procurement Plan | configuration | P | exact |
| 05.01.01.02 | Purchase Forecast | report | P | exact |
| 05.01.01.03 | Procurement Budget | configuration | P | exact |
| 05.02.01.01 | Requisition Creation | transaction | P | strong |
| 05.02.01.02 | Requisition Approval | workflow | P | strong |
| 05.02.01.03 | Requisition Tracking | report | P | strong |
| 05.03.01.01 | RFQ Creation | transaction | P | strong |
| 05.03.01.02 | Supplier Invitation | transaction | P | strong |
| 05.03.01.03 | RFQ Response | transaction | P | strong |
| 05.04.01.01 | Quotation Entry | transaction | P | exact |
| 05.04.01.02 | Quotation Comparison | report | P | strong |
| 05.04.01.03 | Supplier Selection | workflow | P | strong |
| 05.05.01.01 | Standard Purchase Order | transaction | P | exact |
| 05.05.01.02 | Blanket Purchase Order | transaction | P | strong |
| 05.05.01.03 | Purchase Order Approval | workflow | P | strong |
| 05.05.01.04 | Purchase Order Tracking | report | P | strong |
| 05.06.01.01 | Goods Receipt | transaction | P | exact |
| 05.06.01.02 | Service Receipt | transaction | P | strong |
| 05.06.01.03 | Receipt Inspection | transaction | P | strong |
| 05.07.01.01 | Supplier Invoice | transaction | P | exact |
| 05.07.01.02 | Invoice Verification | transaction | P | strong |
| 05.07.01.03 | Invoice Matching | transaction | P | strong |
| 05.07.01.04 | Invoice Approval | workflow | P | strong |
| 05.08.01.01 | Goods Return | transaction | P | exact |
| 05.08.01.02 | Service Return | transaction | P | strong |
| 05.08.01.03 | Supplier Debit Note | transaction | P | exact |
| 05.09.01.01 | Supplier Master | master | P | exact |
| 05.09.01.02 | Supplier Evaluation | report | P | strong |
| 05.09.01.03 | Supplier Contracts | master | P | strong |
| 05.09.01.04 | Supplier Performance | report | P | strong |
| 06.01.01.01 | Lead Capture | transaction | P | exact |
| 06.01.01.02 | Lead Qualification | transaction | P | exact |
| 06.01.01.03 | Lead Assignment | transaction | P | strong |
| 06.01.01.04 | Lead Conversion | transaction | P | exact |
| 06.02.01.01 | Customer Master | master | P | exact |
| 06.02.01.02 | Contact Management | master | P | strong |
| 06.02.01.03 | Customer Classification | configuration | P | strong |
| 06.02.01.04 | Customer Credit Limits | configuration | P | strong |
| 06.03.01.01 | Sales Opportunities | transaction | D | exact |
| 06.03.01.02 | Sales Pipeline | report | P | exact |
| 06.03.01.03 | Opportunity Stages | configuration | D | exact |
| 06.03.01.04 | Opportunity Forecast | report | D | strong |
| 06.04.01.01 | Calls | transaction | P | exact |
| 06.04.01.02 | Meetings | transaction | P | exact |
| 06.04.01.03 | Follow-ups | transaction | P | exact |
| 06.04.01.04 | Tasks | transaction | P | exact |
| 06.05.01.01 | Quotation Creation | transaction | P | strong |
| 06.05.01.02 | Pricing | configuration | P | exact |
| 06.05.01.03 | Discounts | configuration | P | exact |
| 06.05.01.04 | Quotation Approval | workflow | P | strong |
| 06.06.01.01 | Sales Order | transaction | P | exact |
| 06.06.01.02 | Order Approval | workflow | P | strong |
| 06.06.01.03 | Order Fulfilment | transaction | P | strong |
| 06.06.01.04 | Order Tracking | report | P | strong |
| 06.07.01.01 | Delivery Note | transaction | P | exact |
| 06.07.01.02 | AR Invoice | transaction | P | exact |
| 06.07.01.03 | Credit Note | transaction | P | exact |
| 06.07.01.04 | Customer Advances | transaction | D | exact |
| 06.08.01.01 | Customer Complaints | transaction | P | exact |
| 06.08.01.02 | Service Requests | transaction | P | exact |
| 06.08.01.03 | Customer Follow-up | transaction | P | strong |
| 06.08.01.04 | CRM Analytics | report | P | exact |
| 07.01.01.01 | Item Master | master | P | exact |
| 07.01.01.02 | Item Categories | configuration | P | exact |
| 07.01.01.03 | Units of Measure | configuration | P | exact |
| 07.01.01.04 | Item Attributes | configuration | P | exact |
| 07.02.01.01 | Warehouse Master | master | P | strong |
| 07.02.01.02 | Bin Locations | master | P | exact |
| 07.02.01.03 | Warehouse Zones | configuration | P | exact |
| 07.02.01.04 | Warehouse Capacity | report | P | strong |
| 07.03.01.01 | Opening Stock | transaction | P | exact |
| 07.03.01.02 | Goods Receipt | transaction | P | exact |
| 07.03.01.03 | Goods Issue | transaction | P | exact |
| 07.03.01.04 | Stock Transfer | transaction | P | exact |
| 07.03.01.05 | Stock Adjustment | transaction | P | exact |
| 07.04.01.01 | Purchase Return | transaction | P | exact |
| 07.04.01.02 | Sales Return | transaction | P | exact |
| 07.04.01.03 | Return Inspection | transaction | P | exact |
| 07.05.01.01 | Stock Reservation | transaction | P | exact |
| 07.05.01.02 | Reorder Levels | configuration | P | strong |
| 07.05.01.03 | Min / Max Levels | configuration | P | strong |
| 07.05.01.04 | Inventory Counting | transaction | P | strong |
| 07.06.01.01 | Batch Management | master | P | strong |
| 07.06.01.02 | Serial Number Management | master | P | strong |
| 07.06.01.03 | Expiry Management | report | P | exact |
| 07.06.01.04 | Lot Tracking | report | P | strong |
| 07.07.01.01 | Inventory Valuation | report | P | exact |
| 07.07.01.02 | Stock Aging | report | P | exact |
| 07.07.01.03 | Stock Movement | report | P | exact |
| 07.07.01.04 | Inventory Reports | report | P | strong |
| 08.01.01.01 | Bill of Materials | master | P | exact |
| 08.01.01.02 | BOM Versions | master | P | exact |
| 08.01.01.03 | Routing | master | P | exact |
| 08.01.01.04 | Production Specifications | master | P | exact |
| 08.02.01.01 | Production Forecast | report | P | strong |
| 08.02.01.02 | Production Plan | transaction | P | exact |
| 08.02.01.03 | Capacity Planning | report | P | exact |
| 08.02.01.04 | MRP | transaction | P | exact |
| 08.03.01.01 | Work Orders | transaction | P | exact |
| 08.03.01.02 | Production Orders | transaction | P | exact |
| 08.03.01.03 | Material Issue | transaction | P | exact |
| 08.03.01.04 | Material Return | transaction | P | exact |
| 08.04.01.01 | Work Center Master | master | P | strong |
| 08.04.01.02 | Machine Capacity | configuration | P | exact |
| 08.04.01.03 | Labor Capacity | configuration | P | exact |
| 08.04.01.04 | Work Center Scheduling | transaction | P | strong |
| 08.05.01.01 | Production Receipt | transaction | P | exact |
| 08.05.01.02 | By-Products | transaction | P | exact |
| 08.05.01.03 | Scrap Management | transaction | P | exact |
| 08.05.01.04 | Production Completion | transaction | P | strong |
| 08.06.01.01 | Material Cost | report | P | exact |
| 08.06.01.02 | Labor Cost | report | P | exact |
| 08.06.01.03 | Machine Cost | report | P | strong |
| 08.06.01.04 | Production Variance | report | P | strong |
| 09.01.01.01 | Employee Master | master | P | exact |
| 09.01.01.02 | Employee Documents | master | D | strong |
| 09.01.01.03 | Organization Chart | report | D | strong |
| 09.01.01.04 | Employee Contracts | master | D | strong |
| 09.02.01.01 | Job Requisition | transaction | P | exact |
| 09.02.01.02 | Applicant Tracking | transaction | D | exact |
| 09.02.01.03 | Interview Management | transaction | D | strong |
| 09.02.01.04 | Recruitment Selection | transaction | D | strong |
| 09.03.01.01 | Joining Process | transaction | P | exact |
| 09.03.01.02 | Document Collection | transaction | D | exact |
| 09.03.01.03 | Employee Induction | transaction | D | strong |
| 09.03.01.04 | Asset Assignment | transaction | D | exact |
| 09.04.01.01 | Attendance | transaction | P | exact |
| 09.04.01.02 | Leave Management | transaction | D | exact |
| 09.04.01.03 | Holidays | configuration | D | exact |
| 09.04.01.04 | Overtime | transaction | D | exact |
| 09.05.01.01 | Benefits | master | P | exact |
| 09.05.01.02 | Employee Loans | transaction | D | exact |
| 09.05.01.03 | Employee Advances | transaction | D | strong |
| 09.05.01.04 | Insurance | master | D | exact |
| 09.06.01.01 | Performance Management | configuration | D | strong |
| 09.06.01.02 | Training | transaction | D | exact |
| 09.06.01.03 | Career Development | master | D | exact |
| 09.06.01.04 | Performance Reviews | transaction | P | exact |
| 09.07.01.01 | Transfers | transaction | P | exact |
| 09.07.01.02 | Promotions | transaction | D | exact |
| 09.07.01.03 | Disciplinary Management | transaction | X | strong |
| 09.07.01.04 | Employee Separation | transaction | X | exact |
| 09.07.01.05 | End of Service | transaction | X | exact |
| 10.01.01.01 | Project Master | master | P | exact |
| 10.01.01.02 | Project Classification | configuration | P | exact |
| 10.01.01.03 | Project Phases | master | P | exact |
| 10.01.01.04 | Project Activities | master | P | strong |
| 10.02.01.01 | Project Schedule | transaction | P | strong |
| 10.02.01.02 | Resource Planning | transaction | P | strong |
| 10.02.01.03 | Project Budget | configuration | P | exact |
| 10.02.01.04 | Project Forecast | report | P | strong |
| 10.03.01.01 | Cost Codes | master | P | exact |
| 10.03.01.02 | Material Cost | transaction | P | strong |
| 10.03.01.03 | Labor Cost | transaction | P | exact |
| 10.03.01.04 | Equipment Cost | transaction | P | strong |
| 10.04.01.01 | Project Purchase Requisition | transaction | P | strong |
| 10.04.01.02 | Project Purchase Orders | transaction | P | exact |
| 10.04.01.03 | Project Materials | transaction | P | strong |
| 10.04.01.04 | Subcontractor Cost | transaction | P | strong |
| 10.05.01.01 | Project Revenue | configuration | P | strong |
| 10.05.01.02 | Project Billing | transaction | P | exact |
| 10.05.01.03 | Progress Billing | transaction | P | exact |
| 10.05.01.04 | Customer Invoicing | transaction | P | strong |
| 10.06.01.01 | Project Commitments | report | P | strong |
| 10.06.01.02 | Project Profitability | report | P | exact |
| 10.06.01.03 | Project P&L | report | P | exact |
| 10.06.01.04 | Project Cash Flow | report | P | exact |
| 10.06.01.05 | Project Progress | report | P | exact |
| 11.01.01.01 | Annual Budget | configuration | P | exact |
| 11.01.01.02 | Department Budget | configuration | P | exact |
| 11.01.01.03 | Project Budget | configuration | P | exact |
| 11.01.01.04 | Cost Center Budget | configuration | P | exact |
| 11.02.01.01 | Revenue Budget | configuration | P | exact |
| 11.02.01.02 | Expense Budget | configuration | P | exact |
| 11.02.01.03 | Operating Cost Budget | configuration | P | exact |
| 11.03.01.01 | CAPEX Budget | configuration | P | exact |
| 11.03.01.02 | Cash Flow Budget | report | P | exact |
| 11.03.01.03 | Financing Budget | configuration | P | strong |
| 11.04.01.01 | Budget Allocation | transaction | P | exact |
| 11.04.01.02 | Budget Approval | workflow | P | exact |
| 11.04.01.03 | Budget Consumption | report | P | exact |
| 11.04.01.04 | Budget Restrictions | configuration | P | strong |
| 11.05.01.01 | Budget vs Actual | report | P | exact |
| 11.05.01.02 | Forecasting | report | P | exact |
| 11.05.01.03 | Rolling Forecast | report | P | exact |
| 11.05.01.04 | Variance Analysis | report | P | strong |
| 11.05.01.05 | Scenario Planning | transaction | P | exact |
| 12.01.01.01 | Demand Forecasting | report | P | exact |
| 12.01.01.02 | Demand Analysis | report | P | exact |
| 12.01.01.03 | Demand Consolidation | transaction | P | exact |
| 12.02.01.01 | Supply Forecast | report | P | exact |
| 12.02.01.02 | Supply Allocation | transaction | P | exact |
| 12.02.01.03 | Supply Optimization | transaction | P | strong |
| 12.03.01.01 | MRP | transaction | P | exact |
| 12.03.01.02 | Procurement Planning | configuration | P | strong |
| 12.03.01.03 | Inventory Planning | configuration | P | strong |
| 12.04.01.01 | Logistics Planning | transaction | P | strong |
| 12.04.01.02 | Shipment Planning | transaction | P | exact |
| 12.04.01.03 | Transportation Management | transaction | P | strong |
| 12.04.01.04 | Shipment Tracking | report | P | exact |
| 12.05.01.01 | Import Management | transaction | P | strong |
| 12.05.01.02 | Export Management | transaction | P | strong |
| 12.05.01.03 | Customs Documentation | master | P | strong |
| 12.05.01.04 | Trade Compliance | configuration | P | exact |
| 12.06.01.01 | Warehouse Planning | configuration | P | strong |
| 12.06.01.02 | Distribution Planning | transaction | P | exact |
| 12.06.01.03 | Delivery Management | transaction | P | exact |
| 12.06.01.04 | Supply Chain Analytics | report | P | exact |
| 13.01.01.01 | Asset Master | master | P | exact |
| 13.01.01.02 | Asset Categories | configuration | P | exact |
| 13.01.01.03 | Asset Register | report | P | exact |
| 13.01.01.04 | Asset Classification | configuration | P | strong |
| 13.02.01.01 | Asset Purchase | transaction | P | strong |
| 13.02.01.02 | Asset Capitalization | transaction | P | exact |
| 13.02.01.03 | Asset Construction | transaction | P | strong |
| 13.02.01.04 | Asset Opening Balance | transaction | P | exact |
| 13.03.01.01 | Asset Assignment | transaction | P | exact |
| 13.03.01.02 | Asset Transfer | transaction | P | strong |
| 13.03.01.03 | Asset Location | transaction | P | strong |
| 13.03.01.04 | Custodian Management | master | P | strong |
| 13.04.01.01 | Depreciation | transaction | P | exact |
| 13.04.01.02 | Asset Revaluation | transaction | P | exact |
| 13.04.01.03 | Asset Impairment | transaction | P | exact |
| 13.04.01.04 | Asset Valuation | report | P | exact |
| 13.05.01.01 | Preventive Maintenance | configuration | P | exact |
| 13.05.01.02 | Corrective Maintenance | transaction | P | strong |
| 13.05.01.03 | Maintenance Schedule | report | P | exact |
| 13.05.01.04 | Maintenance Cost | report | P | exact |
| 13.06.01.01 | Asset Disposal | transaction | P | exact |
| 13.06.01.02 | Asset Sale | transaction | P | strong |
| 13.06.01.03 | Asset Verification | transaction | P | strong |
| 13.06.01.04 | Asset Insurance | master | P | exact |
| 13.06.01.05 | Asset Reports | report | P | strong |
| 14.01.01.01 | Quality Standards | master | P | exact |
| 14.01.01.02 | Quality Policies | master | P | exact |
| 14.01.01.03 | Quality Specifications | configuration | P | strong |
| 14.02.01.01 | Quality Plans | configuration | P | strong |
| 14.02.01.02 | Inspection Plans | configuration | P | exact |
| 14.02.01.03 | Quality Checklists | master | P | exact |
| 14.02.01.04 | Sampling Plans | configuration | P | exact |
| 14.03.01.01 | Incoming Inspection | transaction | P | exact |
| 14.03.01.02 | In-Process Inspection | transaction | P | strong |
| 14.03.01.03 | Final Inspection | transaction | P | strong |
| 14.03.01.04 | Material Testing | transaction | P | strong |
| 14.04.01.01 | NCR | transaction | P | exact |
| 14.04.01.02 | Defect Management | configuration | P | strong |
| 14.04.01.03 | Non-Conformance Tracking | report | P | strong |
| 14.05.01.01 | Corrective Actions | transaction | P | exact |
| 14.05.01.02 | Preventive Actions | transaction | P | strong |
| 14.05.01.03 | Root Cause Analysis | transaction | P | exact |
| 14.05.01.04 | CAPA Tracking | report | P | strong |
| 14.06.01.01 | Quality Audits | transaction | P | exact |
| 14.06.01.02 | Supplier Quality | report | P | exact |
| 14.06.01.03 | Quality Certificates | master | P | strong |
| 14.06.01.04 | Quality KPIs | report | P | strong |
| 15.01.01.01 | Contract Master | master | P | strong |
| 15.01.01.02 | Client Contracts | master | P | strong |
| 15.01.01.03 | Subcontracts | master | P | exact |
| 15.01.01.04 | Contract Terms | configuration | P | exact |
| 15.02.01.01 | BOQ | master | P | exact |
| 15.02.01.02 | BOQ Rate Management | configuration | P | strong |
| 15.02.01.03 | BOQ Revision | transaction | P | exact |
| 15.02.01.04 | BOQ Quantity Tracking | report | P | strong |
| 15.03.01.01 | Site Management | configuration | P | strong |
| 15.03.01.02 | Work Orders | transaction | P | exact |
| 15.03.01.03 | Project Milestones | report | P | exact |
| 15.03.01.04 | Site Activities | transaction | P | strong |
| 15.04.01.01 | Progress Measurement | transaction | P | strong |
| 15.04.01.02 | Interim Payment Certificate | transaction | P | exact |
| 15.04.01.03 | Progress Billing | transaction | P | exact |
| 15.04.01.04 | Subcontractor Billing | transaction | P | exact |
| 15.05.01.01 | Retention | report | P | exact |
| 15.05.01.02 | Advance Payment | transaction | P | exact |
| 15.05.01.03 | Advance Recovery | transaction | P | exact |
| 15.05.01.04 | Contract Costing | report | P | exact |
| 15.05.01.05 | Contract Profitability | report | P | exact |
| 15.06.01.01 | Performance Bonds | master | P | exact |
| 15.06.01.02 | Retention Bonds | master | P | strong |
| 15.06.01.03 | Bank Guarantees | master | P | exact |
| 15.07.01.01 | Variations | transaction | P | exact |
| 15.07.01.02 | Claims | transaction | P | exact |
| 15.07.01.03 | Extension of Time | transaction | P | exact |
| 15.07.01.04 | Liquidated Damages | report | P | exact |
| 15.08.01.01 | Final Account | transaction | P | exact |
| 15.08.01.02 | Contract Completion | transaction | P | strong |
| 15.08.01.03 | Final Retention Release | transaction | P | exact |
| 15.08.01.04 | Contract Closeout | transaction | P | exact |
| 16.01.01.01 | Chart of Accounts | master | P | exact |
| 16.01.01.02 | Journal Entries | transaction | P | exact |
| 16.01.01.03 | Recurring Journals | configuration | P | exact |
| 16.01.01.04 | General Ledger | report | P | exact |
| 16.02.01.01 | Supplier Invoices | transaction | P | exact |
| 16.02.01.02 | Invoice Verification | transaction | P | strong |
| 16.02.01.03 | VAT Calculation | transaction | P | strong |
| 16.02.01.04 | Invoice Approval | workflow | P | strong |
| 16.02.01.05 | Posting to GL | transaction | P | strong |
| 16.02.01.06 | Payment Due Date | report | P | exact |
| 16.03.01.01 | Customer Invoices | transaction | P | exact |
| 16.03.01.02 | Credit Notes | transaction | P | exact |
| 16.03.01.03 | Customer Receipts | transaction | P | exact |
| 16.03.01.04 | Receipt Allocation | transaction | P | strong |
| 16.03.01.05 | Customer Aging | report | P | strong |
| 16.04.01.01 | Cash Transactions | transaction | P | strong |
| 16.04.01.02 | Bank Transactions | transaction | P | exact |
| 16.04.01.03 | Bank Reconciliation | transaction | P | exact |
| 16.04.01.04 | Cash & Bank Balances | report | P | strong |
| 16.05.01.01 | Asset Capitalization | transaction | P | exact |
| 16.05.01.02 | Depreciation | transaction | P | exact |
| 16.05.01.03 | Asset Disposal | transaction | P | exact |
| 16.05.01.04 | Asset Accounting | report | P | strong |
| 16.06.01.01 | Accruals | transaction | P | exact |
| 16.06.01.02 | Prepayments | transaction | P | exact |
| 16.06.01.03 | Provisions | transaction | P | exact |
| 16.06.01.04 | Period Closing | transaction | P | exact |
| 16.06.01.05 | Year-End Closing | transaction | P | exact |
| 16.07.01.01 | Cost Centers | master | P | exact |
| 16.07.01.02 | Profit Centers | master | P | exact |
| 16.07.01.03 | Cost Allocation | transaction | P | exact |
| 16.07.01.04 | Cost Analysis | report | P | exact |
| 16.08.01.01 | VAT Accounting | configuration | P | strong |
| 16.08.01.02 | Input VAT | report | P | exact |
| 16.08.01.03 | Output VAT | report | P | exact |
| 16.08.01.04 | Tax Adjustments | transaction | P | strong |
| 16.08.01.05 | Tax Reporting | report | P | strong |
| 16.09.01.01 | Intercompany Transactions | transaction | P | exact |
| 16.09.01.02 | Intercompany Reconciliation | report | P | strong |
| 16.09.01.03 | Foreign Currency | configuration | P | exact |
| 16.09.01.04 | Exchange Gain / Loss | transaction | P | strong |
| 16.10.01.01 | Trial Balance | report | P | exact |
| 16.10.01.02 | Profit & Loss | report | P | strong |
| 16.10.01.03 | Balance Sheet | report | P | exact |
| 16.10.01.04 | Cash Flow Statement | report | P | strong |
| 16.10.01.05 | Financial Statements | report | P | exact |
| 17.01.01.01 | Regulatory Requirements | master | P | exact |
| 17.01.01.02 | Compliance Calendar | report | P | exact |
| 17.01.01.03 | Compliance Monitoring | report | P | exact |
| 17.02.01.01 | VAT Compliance | report | P | strong |
| 17.02.01.02 | Tax Compliance | report | P | exact |
| 17.02.01.03 | Tax Returns | master | P | exact |
| 17.02.01.04 | Statutory Reporting | report | P | exact |
| 17.03.01.01 | Control Framework | master | P | exact |
| 17.03.01.02 | Approval Controls | report | P | exact |
| 17.03.01.03 | Segregation of Duties | report | P | exact |
| 17.03.01.04 | Control Testing | transaction | P | exact |
| 17.04.01.01 | Risk Register | master | P | exact |
| 17.04.01.02 | Risk Assessment | transaction | P | exact |
| 17.04.01.03 | Risk Rating | report | P | strong |
| 17.04.01.04 | Risk Mitigation | transaction | P | strong |
| 17.05.01.01 | Audit Planning | configuration | P | exact |
| 17.05.01.02 | Audit Programs | master | P | exact |
| 17.05.01.03 | Audit Testing | transaction | P | strong |
| 17.05.01.04 | Audit Findings | transaction | P | exact |
| 17.06.01.01 | Audit Requests | transaction | P | strong |
| 17.06.01.02 | Auditor Information | master | P | strong |
| 17.06.01.03 | Audit Evidence | transaction | P | strong |
| 17.06.01.04 | Audit Responses | transaction | P | strong |
| 17.07.01.01 | Corrective Actions | transaction | P | exact |
| 17.07.01.02 | Action Plans | transaction | P | strong |
| 17.07.01.03 | Action Tracking | report | P | strong |
| 17.07.01.04 | Closure Verification | transaction | P | exact |
| 17.08.01.01 | Fraud Monitoring | report | P | strong |
| 17.08.01.02 | Exception Monitoring | report | P | strong |
| 17.08.01.03 | Policy Compliance | report | P | strong |
| 17.08.01.04 | Document Retention | configuration | P | exact |
| 17.08.01.05 | Compliance Dashboard | report | P | weak |

## 7. Level 1–3 register (270 items)

| Level | Code | Name | Renders | Content |
| --- | --- | --- | --- | --- |
| L1 | 01 | 01 — SYSTEM MANAGEMENT | yes | table/form/chart |
| L2 | 01.01 | Company & Organization Setup | yes | cards/text |
| L3 | 01.01.01 | Company Setup | yes | table/form/chart |
| L3 | 01.01.02 | Branch & Location Setup | yes | table/form/chart |
| L3 | 01.01.03 | Organizational Structure | yes | table/form/chart |
| L3 | 01.01.04 | Fiscal Year | yes | cards/text |
| L3 | 01.01.05 | Posting Periods | yes | table/form/chart |
| L3 | 01.01.06 | Group & Holding Hierarchy | yes | cards/text |
| L2 | 01.02 | User & Access Management | yes | table/form/chart |
| L3 | 01.02.01 | User & Access Controls | yes | table/form/chart |
| L2 | 01.03 | Workflow & Approval Management | yes | table/form/chart |
| L3 | 01.03.01 | Approval Engines & Matrices | yes | table/form/chart |
| L2 | 01.04 | Financial & Period Controls | yes | table/form/chart |
| L3 | 01.04.01 | Posting & Period Governance | yes | table/form/chart |
| L2 | 01.05 | Master Data Management | yes | table/form/chart |
| L3 | 01.05.01 | Master Data Governance | yes | table/form/chart |
| L2 | 01.06 | Notifications & System Alerts | yes | cards/text |
| L3 | 01.06.01 | Notification Engines | yes | cards/text |
| L2 | 01.07 | Audit Trail & Activity Monitoring | yes | table/form/chart |
| L3 | 01.07.01 | Forensic Audit Logging | yes | table/form/chart |
| L2 | 01.08 | Integration & API Management | yes | table/form/chart |
| L3 | 01.08.01 | API Gateways & Integrations | yes | table/form/chart |
| L2 | 01.09 | Backup & Recovery | yes | table/form/chart |
| L3 | 01.09.01 | Disaster Recovery & Snapshots | yes | table/form/chart |
| L2 | 01.10 | Security Management | yes | table/form/chart |
| L3 | 01.10.01 | Security Governance & Policies | yes | table/form/chart |
| L1 | 02 | 02 — BUSINESS INTELLIGENCE & REPORTING | yes | table/form/chart |
| L2 | 02.01 | Management Dashboards | yes | table/form/chart |
| L3 | 02.01.01 | Executive & Departmental Dashboards | yes | table/form/chart |
| L2 | 02.02 | KPI Management | yes | cards/text |
| L3 | 02.02.01 | Target Definition & Scorecards | yes | cards/text |
| L2 | 02.03 | Financial Reporting | yes | table/form/chart |
| L3 | 02.03.01 | Statutory & Management Accounts | yes | table/form/chart |
| L2 | 02.04 | Operational Reporting | yes | table/form/chart |
| L3 | 02.04.01 | Functional Domain Reports | yes | table/form/chart |
| L2 | 02.05 | Management Analysis | yes | table/form/chart |
| L3 | 02.05.01 | Strategic Profitability & Analytics | yes | table/form/chart |
| L2 | 02.06 | Variance & Aging Analysis | yes | table/form/chart |
| L3 | 02.06.01 | Variance & Aging Schedules | yes | table/form/chart |
| L2 | 02.07 | Report Builder | yes | cards/text |
| L3 | 02.07.01 | Ad-Hoc Design & Delivery | yes | cards/text |
| L1 | 03 | 03 — ADMINISTRATION & GENERAL BUSINESS MANAGEMENT | yes | table/form/chart |
| L2 | 03.01 | Office Administration | yes | cards/text |
| L3 | 03.01.01 | Facility & Office Services | yes | cards/text |
| L2 | 03.02 | Correspondence Management | yes | table/form/chart |
| L3 | 03.02.01 | Official Mail & Letters | yes | table/form/chart |
| L2 | 03.03 | Document Management | yes | table/form/chart |
| L3 | 03.03.01 | DMS & Digital Archiving | yes | table/form/chart |
| L2 | 03.04 | Internal Requests | yes | table/form/chart |
| L3 | 03.04.01 | Service Ticketing & Approvals | yes | table/form/chart |
| L2 | 03.05 | Task & Activity Management | yes | cards/text |
| L3 | 03.05.01 | Task Orchestration & Tracking | yes | cards/text |
| L2 | 03.06 | Meeting Management | yes | cards/text |
| L3 | 03.06.01 | Meetings & Minutes of Meeting (MoM) | yes | cards/text |
| L2 | 03.07 | Travel & Transportation Administration | yes | table/form/chart |
| L3 | 03.07.01 | Business Travel & Fleet Pooling | yes | table/form/chart |
| L2 | 03.08 | General Business Services | yes | cards/text |
| L3 | 03.08.01 | Office Facilities & Services | yes | cards/text |
| L1 | 04 | 04 — BANKING & TREASURY MANAGEMENT | yes | table/form/chart |
| L2 | 04.01 | Bank Management | yes | cards/text |
| L3 | 04.01.01 | Bank Master & Mandates | yes | cards/text |
| L2 | 04.02 | Cash Management | yes | cards/text |
| L3 | 04.02.01 | Physical Cash & Positions | yes | cards/text |
| L2 | 04.03 | Payment Management | yes | table/form/chart |
| L3 | 04.03.01 | Disbursements & Payment Runs | yes | table/form/chart |
| L2 | 04.04 | Receipt Management | yes | table/form/chart |
| L3 | 04.04.01 | Receipting & Collections | yes | table/form/chart |
| L2 | 04.05 | Bank Reconciliation | yes | table/form/chart |
| L3 | 04.05.01 | Statement Matching & Reconciliation | yes | table/form/chart |
| L2 | 04.06 | Petty Cash | yes | cards/text |
| L3 | 04.06.01 | Imprest Funds & Petty Cash | yes | cards/text |
| L2 | 04.07 | Treasury Management | yes | table/form/chart |
| L3 | 04.07.01 | Liquidity & PDC Vault | yes | table/form/chart |
| L1 | 05 | 05 — PROCUREMENT & PURCHASING | yes | cards/text |
| L2 | 05.01 | Purchase Planning | yes | table/form/chart |
| L3 | 05.01.01 | Procurement Strategy & Forecasting | yes | table/form/chart |
| L2 | 05.02 | Purchase Requisition | yes | table/form/chart |
| L3 | 05.02.01 | Requisitions & Approval Routing | yes | table/form/chart |
| L2 | 05.03 | Request for Quotation | yes | cards/text |
| L3 | 05.03.01 | Tenders & RFQ Sourcing | yes | cards/text |
| L2 | 05.04 | Supplier Quotation | yes | table/form/chart |
| L3 | 05.04.01 | Bid Comparison & Award | yes | table/form/chart |
| L2 | 05.05 | Purchase Orders | yes | cards/text |
| L3 | 05.05.01 | Purchase Order Execution | yes | cards/text |
| L2 | 05.06 | Purchasing Receipts | yes | cards/text |
| L3 | 05.06.01 | Receiving & Inspection | yes | cards/text |
| L2 | 05.07 | Purchase Invoice | yes | cards/text |
| L3 | 05.07.01 | Accounts Payable Invoicing | yes | cards/text |
| L2 | 05.08 | Purchase Returns | yes | cards/text |
| L3 | 05.08.01 | Vendor Returns & Debit Notes | yes | cards/text |
| L2 | 05.09 | Supplier Management | yes | table/form/chart |
| L3 | 05.09.01 | Vendor Lifecycle & Evaluation | yes | table/form/chart |
| L1 | 06 | 06 — SALES & CRM | yes | table/form/chart |
| L2 | 06.01 | Lead Management | yes | table/form/chart |
| L3 | 06.01.01 | Lead Qualification & Funnel | yes | table/form/chart |
| L2 | 06.02 | Customer Management | yes | cards/text |
| L3 | 06.02.01 | Customer Master & Credit | yes | cards/text |
| L2 | 06.03 | Opportunity Management | yes | cards/text |
| L3 | 06.03.01 | Pipeline & Opportunity Stages | yes | cards/text |
| L2 | 06.04 | Sales Activities | yes | cards/text |
| L3 | 06.04.01 | Client Engagements & Interactions | yes | cards/text |
| L2 | 06.05 | Sales Quotations | yes | table/form/chart |
| L3 | 06.05.01 | Quotation Generation & Pricing | yes | table/form/chart |
| L2 | 06.06 | Sales Orders | yes | table/form/chart |
| L3 | 06.06.01 | Sales Order Processing | yes | table/form/chart |
| L2 | 06.07 | Delivery & Billing | yes | table/form/chart |
| L3 | 06.07.01 | Dispatch, Invoicing & Advances | yes | table/form/chart |
| L2 | 06.08 | Customer Service | yes | cards/text |
| L3 | 06.08.01 | Service Ticketing & Satisfaction | yes | cards/text |
| L1 | 07 | 07 — INVENTORY & WAREHOUSE MANAGEMENT | yes | cards/text |
| L2 | 07.01 | Item Master | yes | table/form/chart |
| L3 | 07.01.01 | SKU & Category Management | yes | table/form/chart |
| L2 | 07.02 | Warehouse Management | yes | cards/text |
| L3 | 07.02.01 | Warehouse Topography & Bins | yes | cards/text |
| L2 | 07.03 | Stock Transactions | yes | table/form/chart |
| L3 | 07.03.01 | Movement & Stock Postings | yes | table/form/chart |
| L2 | 07.04 | Stock Returns | yes | cards/text |
| L3 | 07.04.01 | Reverse Logistics & Inspections | yes | cards/text |
| L2 | 07.05 | Inventory Control | yes | table/form/chart |
| L3 | 07.05.01 | Stock Policies & Cycle Counting | yes | table/form/chart |
| L2 | 07.06 | Traceability | yes | cards/text |
| L3 | 07.06.01 | Lot & Serial Traceability | yes | cards/text |
| L2 | 07.07 | Inventory Valuation & Reporting | yes | table/form/chart |
| L3 | 07.07.01 | Valuation & Stock Ledgers | yes | table/form/chart |
| L1 | 08 | 08 — MANUFACTURING / PRODUCTION | yes | cards/text |
| L2 | 08.01 | Product & BOM Management | yes | table/form/chart |
| L3 | 08.01.01 | Bill of Materials & Routings | yes | table/form/chart |
| L2 | 08.02 | Production Planning | yes | cards/text |
| L3 | 08.02.01 | MPS, MRP & Capacity Planning | yes | cards/text |
| L2 | 08.03 | Production Orders | yes | cards/text |
| L3 | 08.03.01 | Work Orders & Material Staging | yes | cards/text |
| L2 | 08.04 | Work Centers | yes | cards/text |
| L3 | 08.04.01 | Machines & Labor Work Centers | yes | cards/text |
| L2 | 08.05 | Production Output | yes | cards/text |
| L3 | 08.05.01 | Completion, By-Products & Scrap | yes | cards/text |
| L2 | 08.06 | Production Costing | yes | cards/text |
| L3 | 08.06.01 | WIP Cost Absorption & Variances | yes | cards/text |
| L1 | 09 | 09 — HUMAN RESOURCES (HR) | yes | cards/text |
| L2 | 09.01 | Employee Management | yes | cards/text |
| L3 | 09.01.01 | Employee Master & Org Charts | yes | cards/text |
| L2 | 09.02 | Recruitment | yes | cards/text |
| L3 | 09.02.01 | Job Requisitions & ATS | yes | cards/text |
| L2 | 09.03 | Employee Onboarding | yes | cards/text |
| L3 | 09.03.01 | New Hire Provisioning & Induction | yes | cards/text |
| L2 | 09.04 | Attendance & Leave | yes | cards/text |
| L3 | 09.04.01 | Time, Attendance & Leave Rosters | yes | table/form/chart |
| L2 | 09.05 | Employee Benefits | yes | cards/text |
| L3 | 09.05.01 | Loans, Allowances & Insurance | yes | cards/text |
| L2 | 09.06 | Performance & Development | yes | cards/text |
| L3 | 09.06.01 | Appraisals & Training | yes | cards/text |
| L2 | 09.07 | Employee Lifecycle | yes | cards/text |
| L3 | 09.07.01 | Transfers, Promotions & Offboarding | yes | cards/text |
| L1 | 10 | 10 — PROJECT MANAGEMENT & JOB COSTING | yes | table/form/chart |
| L2 | 10.01 | Project Setup | yes | table/form/chart |
| L3 | 10.01.01 | Charters, Phases & WBS | yes | table/form/chart |
| L2 | 10.02 | Project Planning | yes | cards/text |
| L3 | 10.02.01 | Gantt Schedules, Budgets & Cash Projections | yes | cards/text |
| L2 | 10.03 | Project Costing | yes | table/form/chart |
| L3 | 10.03.01 | Cost Breakdown Structure (CBS) & Job Costing | yes | table/form/chart |
| L2 | 10.04 | Project Procurement | yes | table/form/chart |
| L3 | 10.04.01 | Site Requisitions & Subcontracts | yes | table/form/chart |
| L2 | 10.05 | Project Billing | yes | cards/text |
| L3 | 10.05.01 | Progress Invoicing & Milestones | yes | cards/text |
| L2 | 10.06 | Project Performance | yes | cards/text |
| L3 | 10.06.01 | Profitability, EVA & Progress | yes | cards/text |
| L1 | 11 | 11 — BUDGETING & FINANCIAL PLANNING | yes | table/form/chart |
| L2 | 11.01 | Budget Structure | yes | table/form/chart |
| L3 | 11.01.01 | Budget Models & Hierarchies | yes | table/form/chart |
| L2 | 11.02 | Operating Budget | yes | table/form/chart |
| L3 | 11.02.01 | Revenue & OPEX Planning | yes | table/form/chart |
| L2 | 11.03 | Capital & Cash Budget | yes | table/form/chart |
| L3 | 11.03.01 | CAPEX & Cash Flow Budgets | yes | table/form/chart |
| L2 | 11.04 | Budget Control | yes | cards/text |
| L3 | 11.04.01 | Spending Controls & Thresholds | yes | cards/text |
| L2 | 11.05 | Forecasting & Analysis | yes | table/form/chart |
| L3 | 11.05.01 | Rolling Forecasts & Scenarios | yes | table/form/chart |
| L1 | 12 | 12 — SUPPLY CHAIN MANAGEMENT (SCM) | yes | cards/text |
| L2 | 12.01 | Demand Planning | yes | cards/text |
| L3 | 12.01.01 | Demand Forecasting & Consensus | yes | cards/text |
| L2 | 12.02 | Supply Planning | yes | cards/text |
| L3 | 12.02.01 | Supply Allocation & Optimization | yes | cards/text |
| L2 | 12.03 | Material Planning | yes | table/form/chart |
| L3 | 12.03.01 | MRP & Replenishment Schedules | yes | table/form/chart |
| L2 | 12.04 | Logistics Management | yes | cards/text |
| L3 | 12.04.01 | Shipments & Fleet Logistics | yes | cards/text |
| L2 | 12.05 | Import & Export | yes | table/form/chart |
| L3 | 12.05.01 | Customs, Tariff & Trade Compliance | yes | table/form/chart |
| L2 | 12.06 | Distribution | yes | cards/text |
| L3 | 12.06.01 | Network Distribution & Hubs | yes | cards/text |
| L1 | 13 | 13 — ASSET MANAGEMENT | yes | cards/text |
| L2 | 13.01 | Asset Master | yes | cards/text |
| L3 | 13.01.01 | Fixed Asset Register & Classification | yes | cards/text |
| L2 | 13.02 | Asset Acquisition | yes | cards/text |
| L3 | 13.02.01 | Capitalization & CWIP | yes | cards/text |
| L2 | 13.03 | Asset Assignment & Transfer | yes | table/form/chart |
| L3 | 13.03.01 | Custodianship & Relocation | yes | table/form/chart |
| L2 | 13.04 | Asset Valuation | yes | table/form/chart |
| L3 | 13.04.01 | Depreciation & Impairment | yes | table/form/chart |
| L2 | 13.05 | Asset Maintenance | yes | cards/text |
| L3 | 13.05.01 | Preventive & Corrective Maintenance | yes | cards/text |
| L2 | 13.06 | Asset Disposal & Verification | yes | table/form/chart |
| L3 | 13.06.01 | Disposals, Physical Audit & Insurance | yes | table/form/chart |
| L1 | 14 | 14 — QUALITY MANAGEMENT (QMS) | yes | cards/text |
| L2 | 14.01 | Quality Standards | yes | cards/text |
| L3 | 14.01.01 | Standards & Technical Specifications | yes | cards/text |
| L2 | 14.02 | Quality Planning | yes | cards/text |
| L3 | 14.02.01 | Inspection Plans & Checklists | yes | cards/text |
| L2 | 14.03 | Inspection & Testing | yes | cards/text |
| L3 | 14.03.01 | Quality Testing & Certificate of Analysis | yes | cards/text |
| L2 | 14.04 | Non-Conformance | yes | cards/text |
| L3 | 14.04.01 | NCRs, Quarantine & Disposition | yes | cards/text |
| L2 | 14.05 | Corrective & Preventive Actions | yes | cards/text |
| L3 | 14.05.01 | CAPA & 8D Problem Solving | yes | cards/text |
| L2 | 14.06 | Quality Audit & Reporting | yes | cards/text |
| L3 | 14.06.01 | Quality Audits, Certificates & KPIs | yes | cards/text |
| L1 | 15 | 15 — CONSTRUCTION / CONTRACT MANAGEMENT | yes | cards/text |
| L2 | 15.01 | Contract Management | yes | cards/text |
| L3 | 15.01.01 | Prime Contracts & Subcontracts | yes | cards/text |
| L2 | 15.02 | BOQ Management | yes | table/form/chart |
| L3 | 15.02.01 | Bill of Quantities & Rate Analysis | yes | table/form/chart |
| L2 | 15.03 | Site & Work Management | yes | cards/text |
| L3 | 15.03.01 | Site Diary, Work Orders & Milestones | yes | cards/text |
| L2 | 15.04 | Progress & Billing | yes | cards/text |
| L3 | 15.04.01 | Measurement & Payment Certificates (IPC) | yes | cards/text |
| L2 | 15.05 | Contract Financial Management | yes | cards/text |
| L3 | 15.05.01 | Retention, Advances & Profitability | yes | cards/text |
| L2 | 15.06 | Bonds & Guarantees | yes | cards/text |
| L3 | 15.06.01 | Bank Guarantees & Bonds | yes | cards/text |
| L2 | 15.07 | Variations & Claims | yes | table/form/chart |
| L3 | 15.07.01 | Variation Orders & EOT Claims | yes | table/form/chart |
| L2 | 15.08 | Contract Closeout | yes | cards/text |
| L3 | 15.08.01 | Final Accounts & Retention Release | yes | cards/text |
| L1 | 16 | 16 — FINANCIAL ACCOUNTING & REPORTING | yes | table/form/chart |
| L2 | 16.01 | General Ledger | yes | table/form/chart |
| L3 | 16.01.01 | Chart of Accounts & Journals | yes | table/form/chart |
| L2 | 16.02 | Accounts Payable | yes | cards/text |
| L3 | 16.02.01 | Supplier Invoices & AP Sub-ledger | yes | cards/text |
| L2 | 16.03 | Accounts Receivable | yes | cards/text |
| L3 | 16.03.01 | Customer Invoices & AR Aging | yes | cards/text |
| L2 | 16.04 | Cash & Bank Accounting | yes | cards/text |
| L3 | 16.04.01 | Treasury & Bank Ledgers | yes | cards/text |
| L2 | 16.05 | Fixed Assets Accounting | yes | cards/text |
| L3 | 16.05.01 | Asset Sub-ledger & Depreciation Postings | yes | cards/text |
| L2 | 16.06 | Period-End Accounting | yes | table/form/chart |
| L3 | 16.06.01 | Closing & Adjustments | yes | table/form/chart |
| L2 | 16.07 | Cost Accounting | yes | cards/text |
| L3 | 16.07.01 | Cost & Profit Centers | yes | cards/text |
| L2 | 16.08 | Tax & VAT Accounting | yes | cards/text |
| L3 | 16.08.01 | VAT & Statutory Tax Returns | yes | cards/text |
| L2 | 16.09 | Intercompany & Foreign Currency | yes | table/form/chart |
| L3 | 16.09.01 | Intercompany & FX Revaluations | yes | table/form/chart |
| L2 | 16.10 | Financial Statements | yes | table/form/chart |
| L3 | 16.10.01 | Statutory Financial Statements | yes | table/form/chart |
| L1 | 17 | 17 — COMPLIANCE, RISK & AUDIT | yes | table/form/chart |
| L2 | 17.01 | Regulatory Compliance | yes | table/form/chart |
| L3 | 17.01.01 | Statutory Mandates & Calendar | yes | table/form/chart |
| L2 | 17.02 | Tax Compliance | yes | table/form/chart |
| L3 | 17.02.01 | Tax Returns & Statutory Filings | yes | table/form/chart |
| L2 | 17.03 | Internal Controls | yes | table/form/chart |
| L3 | 17.03.01 | COSO Control Testing & SoD | yes | table/form/chart |
| L2 | 17.04 | Risk Management | yes | table/form/chart |
| L3 | 17.04.01 | Enterprise Risk Matrix & Mitigation | yes | table/form/chart |
| L2 | 17.05 | Internal Audit | yes | cards/text |
| L3 | 17.05.01 | Audit Programs, Workpapers & Findings | yes | cards/text |
| L2 | 17.06 | External Audit | yes | table/form/chart |
| L3 | 17.06.01 | PBC Requests, Evidence & Responses | yes | table/form/chart |
| L2 | 17.07 | Corrective Actions | yes | cards/text |
| L3 | 17.07.01 | Remediation Plans & Closure | yes | cards/text |
| L2 | 17.08 | Fraud & Compliance Monitoring | yes | cards/text |
| L3 | 17.08.01 | Fraud Detection & Exception Monitoring | yes | cards/text |
