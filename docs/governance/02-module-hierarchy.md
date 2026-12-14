# Module hierarchy as shipped (levels 1 to 3)

> **Evidence level: VERIFIED (as implemented), NOT an approved requirement.** This file is generated from
> `src/navigation/data/modules_*.ts` by `scripts/generate-hierarchy-doc.ts`. The original approved hierarchy
> document was not found (see [source register](10-source-register-and-gaps.md)), so nothing here proves the shipped
> structure matches what the owner approved. Do not edit by hand; regenerate.

Totals: **17 modules, 124 functional areas, 129 processes, 525 transactions** (795 items).
Codes are hierarchical: a child code is its parent code plus a suffix. URLs follow `/m/:module/:area/:process/:transaction`.

## Modules

| Code | Module | Route id | In-app phase label | Category | Areas | Processes | Transactions |
| --- | --- | --- | --- | --- | ---: | ---: | ---: |
| 01 | SYSTEM MANAGEMENT | `system-management` | Phase 2 — System Management | Enterprise Management | 10 | 15 | 70 |
| 02 | BUSINESS INTELLIGENCE & REPORTING | `business-intelligence` | Phase 3 — BI & Reporting | Governance & Analytics | 7 | 7 | 29 |
| 03 | ADMINISTRATION & GENERAL BUSINESS MANAGEMENT | `administration` | Phase 4 — Administration | Enterprise Management | 8 | 8 | 32 |
| 04 | BANKING & TREASURY MANAGEMENT | `banking-treasury` | Phase 5 — Banking & Treasury | Core Finance | 7 | 7 | 29 |
| 05 | PROCUREMENT & PURCHASING | `procurement` | Phase 6 — Procurement | Operations & Supply | 9 | 9 | 30 |
| 06 | SALES & CRM | `sales-crm` | Phase 7 — Sales & CRM | Operations & Supply | 8 | 8 | 32 |
| 07 | INVENTORY & WAREHOUSE MANAGEMENT | `inventory` | Phase 8 — Inventory | Operations & Supply | 7 | 7 | 28 |
| 08 | MANUFACTURING / PRODUCTION | `manufacturing` | Phase 9 — Manufacturing | Operations & Supply | 6 | 6 | 24 |
| 09 | HUMAN RESOURCES (HR) | `hr` | Phase 10 — HR | Enterprise Management | 7 | 7 | 29 |
| 10 | PROJECT MANAGEMENT & JOB COSTING | `projects` | Phase 11 — Projects & Job Costing | Operations & Supply | 6 | 6 | 25 |
| 11 | BUDGETING & FINANCIAL PLANNING | `budgeting` | Phase 12 — Budgeting | Core Finance | 5 | 5 | 19 |
| 12 | SUPPLY CHAIN MANAGEMENT (SCM) | `scm` | Phase 13 — SCM | Operations & Supply | 6 | 6 | 21 |
| 13 | ASSET MANAGEMENT | `assets` | Phase 14 — Asset Management | Core Finance | 6 | 6 | 25 |
| 14 | QUALITY MANAGEMENT (QMS) | `quality` | Phase 15 — QMS | Governance & Analytics | 6 | 6 | 22 |
| 15 | CONSTRUCTION / CONTRACT MANAGEMENT | `construction` | Phase 16 — Construction / Contract | Operations & Supply | 8 | 8 | 32 |
| 16 | FINANCIAL ACCOUNTING & REPORTING | `financial-accounting` | Phase 17 — Financial Accounting | Core Finance | 10 | 10 | 46 |
| 17 | COMPLIANCE, RISK & AUDIT | `compliance-risk-audit` | Phase 18 — Compliance, Risk & Audit | Governance & Analytics | 8 | 8 | 32 |

## Functional areas and processes

Level 4 transactions are listed in [02a](02a-module-hierarchy-level-4.md).

### 01 SYSTEM MANAGEMENT

Description in code: Enterprise governance, security policies, multi-company structure, role-based access control, workflow matrices, and audit logging.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 01.01 | Company & Organization Setup | 01.01.01 Company Setup | 5 |
| 01.01 | Company & Organization Setup | 01.01.02 Branch & Location Setup | 4 |
| 01.01 | Company & Organization Setup | 01.01.03 Organizational Structure | 4 |
| 01.01 | Company & Organization Setup | 01.01.04 Fiscal Year | 4 |
| 01.01 | Company & Organization Setup | 01.01.05 Posting Periods | 4 |
| 01.01 | Company & Organization Setup | 01.01.06 Group & Holding Hierarchy | 4 |
| 01.02 | User & Access Management | 01.02.01 User & Access Controls | 5 |
| 01.03 | Workflow & Approval Management | 01.03.01 Approval Engines & Matrices | 5 |
| 01.04 | Financial & Period Controls | 01.04.01 Posting & Period Governance | 5 |
| 01.05 | Master Data Management | 01.05.01 Master Data Governance | 5 |
| 01.06 | Notifications & System Alerts | 01.06.01 Notification Engines | 5 |
| 01.07 | Audit Trail & Activity Monitoring | 01.07.01 Forensic Audit Logging | 5 |
| 01.08 | Integration & API Management | 01.08.01 API Gateways & Integrations | 5 |
| 01.09 | Backup & Recovery | 01.09.01 Disaster Recovery & Snapshots | 5 |
| 01.10 | Security Management | 01.10.01 Security Governance & Policies | 5 |

### 02 BUSINESS INTELLIGENCE & REPORTING

Description in code: Executive KPI dashboards, real-time multidimensional financial reporting, operational analytics, variance analyzers, and custom query builders.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 02.01 | Management Dashboards | 02.01.01 Executive & Departmental Dashboards | 4 |
| 02.02 | KPI Management | 02.02.01 Target Definition & Scorecards | 4 |
| 02.03 | Financial Reporting | 02.03.01 Statutory & Management Accounts | 4 |
| 02.04 | Operational Reporting | 02.04.01 Functional Domain Reports | 5 |
| 02.05 | Management Analysis | 02.05.01 Strategic Profitability & Analytics | 4 |
| 02.06 | Variance & Aging Analysis | 02.06.01 Variance & Aging Schedules | 4 |
| 02.07 | Report Builder | 02.07.01 Ad-Hoc Design & Delivery | 4 |

### 03 ADMINISTRATION & GENERAL BUSINESS MANAGEMENT

Description in code: Corporate office administration, digital mailroom & correspondence tracking, document version archiving, meeting management, and internal request routing.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 03.01 | Office Administration | 03.01.01 Facility & Office Services | 4 |
| 03.02 | Correspondence Management | 03.02.01 Official Mail & Letters | 4 |
| 03.03 | Document Management | 03.03.01 DMS & Digital Archiving | 4 |
| 03.04 | Internal Requests | 03.04.01 Service Ticketing & Approvals | 4 |
| 03.05 | Task & Activity Management | 03.05.01 Task Orchestration & Tracking | 4 |
| 03.06 | Meeting Management | 03.06.01 Meetings & Minutes of Meeting (MoM) | 4 |
| 03.07 | Travel & Transportation Administration | 03.07.01 Business Travel & Fleet Pooling | 4 |
| 03.08 | General Business Services | 03.08.01 Office Facilities & Services | 4 |

### 04 BANKING & TREASURY MANAGEMENT

Description in code: Corporate bank accounts, electronic payment pipelines, cash forecasting, AI automated statement reconciliation, and post-dated cheque vaults.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 04.01 | Bank Management | 04.01.01 Bank Master & Mandates | 4 |
| 04.02 | Cash Management | 04.02.01 Physical Cash & Positions | 4 |
| 04.03 | Payment Management | 04.03.01 Disbursements & Payment Runs | 4 |
| 04.04 | Receipt Management | 04.04.01 Receipting & Collections | 4 |
| 04.05 | Bank Reconciliation | 04.05.01 Statement Matching & Reconciliation | 4 |
| 04.06 | Petty Cash | 04.06.01 Imprest Funds & Petty Cash | 4 |
| 04.07 | Treasury Management | 04.07.01 Liquidity & PDC Vault | 5 |

### 05 PROCUREMENT & PURCHASING

Description in code: Strategic sourcing, purchase requisition approvals, RFQ bidding matrices, 3-way invoice matching, and supplier performance scorecards.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 05.01 | Purchase Planning | 05.01.01 Procurement Strategy & Forecasting | 3 |
| 05.02 | Purchase Requisition | 05.02.01 Requisitions & Approval Routing | 3 |
| 05.03 | Request for Quotation | 05.03.01 Tenders & RFQ Sourcing | 3 |
| 05.04 | Supplier Quotation | 05.04.01 Bid Comparison & Award | 3 |
| 05.05 | Purchase Orders | 05.05.01 Purchase Order Execution | 4 |
| 05.06 | Purchasing Receipts | 05.06.01 Receiving & Inspection | 3 |
| 05.07 | Purchase Invoice | 05.07.01 Accounts Payable Invoicing | 4 |
| 05.08 | Purchase Returns | 05.08.01 Vendor Returns & Debit Notes | 3 |
| 05.09 | Supplier Management | 05.09.01 Vendor Lifecycle & Evaluation | 4 |

### 06 SALES & CRM

Description in code: Omnichannel lead qualification, sales opportunity pipeline, quote-to-cash execution, AR billing, and customer service satisfaction.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 06.01 | Lead Management | 06.01.01 Lead Qualification & Funnel | 4 |
| 06.02 | Customer Management | 06.02.01 Customer Master & Credit | 4 |
| 06.03 | Opportunity Management | 06.03.01 Pipeline & Opportunity Stages | 4 |
| 06.04 | Sales Activities | 06.04.01 Client Engagements & Interactions | 4 |
| 06.05 | Sales Quotations | 06.05.01 Quotation Generation & Pricing | 4 |
| 06.06 | Sales Orders | 06.06.01 Sales Order Processing | 4 |
| 06.07 | Delivery & Billing | 06.07.01 Dispatch, Invoicing & Advances | 4 |
| 06.08 | Customer Service | 06.08.01 Service Ticketing & Satisfaction | 4 |

### 07 INVENTORY & WAREHOUSE MANAGEMENT

Description in code: Multi-warehouse stock control, bin location tracking, batch & serial traceability, inventory counting, stock adjustments, and FIFO/weighted average valuation.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 07.01 | Item Master | 07.01.01 SKU & Category Management | 4 |
| 07.02 | Warehouse Management | 07.02.01 Warehouse Topography & Bins | 4 |
| 07.03 | Stock Transactions | 07.03.01 Movement & Stock Postings | 5 |
| 07.04 | Stock Returns | 07.04.01 Reverse Logistics & Inspections | 3 |
| 07.05 | Inventory Control | 07.05.01 Stock Policies & Cycle Counting | 4 |
| 07.06 | Traceability | 07.06.01 Lot & Serial Traceability | 4 |
| 07.07 | Inventory Valuation & Reporting | 07.07.01 Valuation & Stock Ledgers | 4 |

### 08 MANUFACTURING / PRODUCTION

Description in code: Multi-level Bill of Materials (BOM), Material Requirements Planning (MRP), routing work centers, shop floor work orders, and production cost variance.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 08.01 | Product & BOM Management | 08.01.01 Bill of Materials & Routings | 4 |
| 08.02 | Production Planning | 08.02.01 MPS, MRP & Capacity Planning | 4 |
| 08.03 | Production Orders | 08.03.01 Work Orders & Material Staging | 4 |
| 08.04 | Work Centers | 08.04.01 Machines & Labor Work Centers | 4 |
| 08.05 | Production Output | 08.05.01 Completion, By-Products & Scrap | 4 |
| 08.06 | Production Costing | 08.06.01 WIP Cost Absorption & Variances | 4 |

### 09 HUMAN RESOURCES (HR)

Description in code: Complete employee lifecycle management, recruitment applicant tracking, biometric attendance, leave balances, benefits, performance reviews, and end of service.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 09.01 | Employee Management | 09.01.01 Employee Master & Org Charts | 4 |
| 09.02 | Recruitment | 09.02.01 Job Requisitions & ATS | 4 |
| 09.03 | Employee Onboarding | 09.03.01 New Hire Provisioning & Induction | 4 |
| 09.04 | Attendance & Leave | 09.04.01 Time, Attendance & Leave Rosters | 4 |
| 09.05 | Employee Benefits | 09.05.01 Loans, Allowances & Insurance | 4 |
| 09.06 | Performance & Development | 09.06.01 Appraisals & Training | 4 |
| 09.07 | Employee Lifecycle | 09.07.01 Transfers, Promotions & Offboarding | 5 |

### 10 PROJECT MANAGEMENT & JOB COSTING

Description in code: Work Breakdown Structures (WBS), project budgeting & forecast, labor & material job costing, subcontractor procurement, progress billing, and Earned Value Analysis.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 10.01 | Project Setup | 10.01.01 Charters, Phases & WBS | 4 |
| 10.02 | Project Planning | 10.02.01 Gantt Schedules, Budgets & Cash Projections | 4 |
| 10.03 | Project Costing | 10.03.01 Cost Breakdown Structure (CBS) & Job Costing | 4 |
| 10.04 | Project Procurement | 10.04.01 Site Requisitions & Subcontracts | 4 |
| 10.05 | Project Billing | 10.05.01 Progress Invoicing & Milestones | 4 |
| 10.06 | Project Performance | 10.06.01 Profitability, EVA & Progress | 5 |

### 11 BUDGETING & FINANCIAL PLANNING

Description in code: Corporate budget hierarchy, annual operating budgets (OPEX), capital expenditure plans (CAPEX), real-time budget consumption controls, and rolling scenario forecasts.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 11.01 | Budget Structure | 11.01.01 Budget Models & Hierarchies | 4 |
| 11.02 | Operating Budget | 11.02.01 Revenue & OPEX Planning | 3 |
| 11.03 | Capital & Cash Budget | 11.03.01 CAPEX & Cash Flow Budgets | 3 |
| 11.04 | Budget Control | 11.04.01 Spending Controls & Thresholds | 4 |
| 11.05 | Forecasting & Analysis | 11.05.01 Rolling Forecasts & Scenarios | 5 |

### 12 SUPPLY CHAIN MANAGEMENT (SCM)

Description in code: End-to-end supply chain visibility, multi-tier demand & supply planning, global logistics freight tracking, customs documentation, and distribution network optimization.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 12.01 | Demand Planning | 12.01.01 Demand Forecasting & Consensus | 3 |
| 12.02 | Supply Planning | 12.02.01 Supply Allocation & Optimization | 3 |
| 12.03 | Material Planning | 12.03.01 MRP & Replenishment Schedules | 3 |
| 12.04 | Logistics Management | 12.04.01 Shipments & Fleet Logistics | 4 |
| 12.05 | Import & Export | 12.05.01 Customs, Tariff & Trade Compliance | 4 |
| 12.06 | Distribution | 12.06.01 Network Distribution & Hubs | 4 |

### 13 ASSET MANAGEMENT

Description in code: Fixed asset register, barcode/RFID tracking, automated monthly depreciation runs (Straight Line, Declining Balance), asset revaluation, preventive maintenance, and disposals.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 13.01 | Asset Master | 13.01.01 Fixed Asset Register & Classification | 4 |
| 13.02 | Asset Acquisition | 13.02.01 Capitalization & CWIP | 4 |
| 13.03 | Asset Assignment & Transfer | 13.03.01 Custodianship & Relocation | 4 |
| 13.04 | Asset Valuation | 13.04.01 Depreciation & Impairment | 4 |
| 13.05 | Asset Maintenance | 13.05.01 Preventive & Corrective Maintenance | 4 |
| 13.06 | Asset Disposal & Verification | 13.06.01 Disposals, Physical Audit & Insurance | 5 |

### 14 QUALITY MANAGEMENT (QMS)

Description in code: ISO 9001 quality framework, inspection plans, material laboratory testing, Non-Conformance Reports (NCR), Corrective Actions (CAPA), and audit compliance.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 14.01 | Quality Standards | 14.01.01 Standards & Technical Specifications | 3 |
| 14.02 | Quality Planning | 14.02.01 Inspection Plans & Checklists | 4 |
| 14.03 | Inspection & Testing | 14.03.01 Quality Testing & Certificate of Analysis | 4 |
| 14.04 | Non-Conformance | 14.04.01 NCRs, Quarantine & Disposition | 3 |
| 14.05 | Corrective & Preventive Actions | 14.05.01 CAPA & 8D Problem Solving | 4 |
| 14.06 | Quality Audit & Reporting | 14.06.01 Quality Audits, Certificates & KPIs | 4 |

### 15 CONSTRUCTION / CONTRACT MANAGEMENT

Description in code: FIDIC contracts, hierarchical Bill of Quantities (BOQ), site daily activity logs, Interim Payment Certificates (IPC), retention bonds, claims, and final account closeout.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 15.01 | Contract Management | 15.01.01 Prime Contracts & Subcontracts | 4 |
| 15.02 | BOQ Management | 15.02.01 Bill of Quantities & Rate Analysis | 4 |
| 15.03 | Site & Work Management | 15.03.01 Site Diary, Work Orders & Milestones | 4 |
| 15.04 | Progress & Billing | 15.04.01 Measurement & Payment Certificates (IPC) | 4 |
| 15.05 | Contract Financial Management | 15.05.01 Retention, Advances & Profitability | 5 |
| 15.06 | Bonds & Guarantees | 15.06.01 Bank Guarantees & Bonds | 3 |
| 15.07 | Variations & Claims | 15.07.01 Variation Orders & EOT Claims | 4 |
| 15.08 | Contract Closeout | 15.08.01 Final Accounts & Retention Release | 4 |

### 16 FINANCIAL ACCOUNTING & REPORTING

Description in code: Double-entry General Ledger (GL), Accounts Payable (AP), Accounts Receivable (AR), automated VAT tax reporting, intercompany eliminations, multi-currency, and IFRS financial statements.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 16.01 | General Ledger | 16.01.01 Chart of Accounts & Journals | 4 |
| 16.02 | Accounts Payable | 16.02.01 Supplier Invoices & AP Sub-ledger | 6 |
| 16.03 | Accounts Receivable | 16.03.01 Customer Invoices & AR Aging | 5 |
| 16.04 | Cash & Bank Accounting | 16.04.01 Treasury & Bank Ledgers | 4 |
| 16.05 | Fixed Assets Accounting | 16.05.01 Asset Sub-ledger & Depreciation Postings | 4 |
| 16.06 | Period-End Accounting | 16.06.01 Closing & Adjustments | 5 |
| 16.07 | Cost Accounting | 16.07.01 Cost & Profit Centers | 4 |
| 16.08 | Tax & VAT Accounting | 16.08.01 VAT & Statutory Tax Returns | 5 |
| 16.09 | Intercompany & Foreign Currency | 16.09.01 Intercompany & FX Revaluations | 4 |
| 16.10 | Financial Statements | 16.10.01 Statutory Financial Statements | 5 |

### 17 COMPLIANCE, RISK & AUDIT

Description in code: Enterprise governance (GRC), statutory regulatory compliance calendars, Enterprise Risk Management (ERM) matrix, internal audit fieldwork, external auditor packs, and fraud detection analytics.

| Code | Functional area | Process (L3) | Transactions |
| --- | --- | --- | ---: |
| 17.01 | Regulatory Compliance | 17.01.01 Statutory Mandates & Calendar | 3 |
| 17.02 | Tax Compliance | 17.02.01 Tax Returns & Statutory Filings | 4 |
| 17.03 | Internal Controls | 17.03.01 COSO Control Testing & SoD | 4 |
| 17.04 | Risk Management | 17.04.01 Enterprise Risk Matrix & Mitigation | 4 |
| 17.05 | Internal Audit | 17.05.01 Audit Programs, Workpapers & Findings | 4 |
| 17.06 | External Audit | 17.06.01 PBC Requests, Evidence & Responses | 4 |
| 17.07 | Corrective Actions | 17.07.01 Remediation Plans & Closure | 4 |
| 17.08 | Fraud & Compliance Monitoring | 17.08.01 Fraud Detection & Exception Monitoring | 5 |

