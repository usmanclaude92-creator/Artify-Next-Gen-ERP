# 03. Module dependencies and implementation sequence

## What is verified today

| Fact | Level | Source |
| --- | --- | --- |
| No module imports code from another module; no store reads another module's store. | VERIFIED | audit report 06 (resolver over 243 files) |
| Today's "dependencies" are therefore only shared infrastructure: navigation, shared components, i18n, theme. | VERIFIED | `CLAUDE.md` |
| Real inter-module links (for example AP posting to the ledger) do not exist yet. | VERIFIED | audit report 06 |

## Dependencies that real integration would need

These come from the proposed plan's waves (`docs/DEVELOPMENT_PLAN.md` section 8) and its principle that the general
ledger is the spine. They are **PROPOSED**: they describe how the modules would have to connect, not requirements
the owner approved. The business content of each link (which documents, which accounts) is DECISION NEEDED per wave.

| Module | Needs (proposed) | Level |
| --- | --- | --- |
| 01 System Management | Nothing; every other module needs its tenancy, users, roles, periods and numbering | PROPOSED |
| 16 Financial Accounting | 01. Receives postings from every money-moving module | PROPOSED |
| 05 Procurement | 01, 16 (AP), 07 (receipts) | PROPOSED |
| 06 Sales & CRM | 01, 16 (AR) | PROPOSED |
| 04 Banking & Treasury | 01, 16; payments from 05 and receipts from 06 | PROPOSED |
| 07 Inventory, 12 SCM | 01, 16; 05 for receipts | PROPOSED |
| 10 Projects, 15 Construction | 01, 16; 05, 07 and timesheets for job cost | PROPOSED |
| 13 Assets, 11 Budgeting | 01, 16; 13 capitalises from 05; 11 controls commitments from 05 | PROPOSED |
| 09 HR (payroll) | 01, 16 | PROPOSED |
| 08 Manufacturing, 14 Quality | 01, 16, 07 | PROPOSED |
| 17 Compliance, 02 BI, 03 Administration | Data from all earlier modules | PROPOSED |

## Proposed implementation sequence

Source: `docs/DEVELOPMENT_PLAN.md` section 8; the same order underlies tasks T-16 to T-25 in [04](04-phases-and-task-tracking.md). **PROPOSED, not owner-approved** (decision D-04, D-05).

| Step | Scope | Modules | Depends on |
| --- | --- | --- | --- |
| Platform | Identity, tenancy, authorisation, audit, workflow, observability | 01 and the API | Owner decisions D-02, D-03 |
| Wave 1 | Financial Accounting core | 16 | Platform |
| Wave 2 | Procure-to-Pay | 05, 16 (AP), 07 (receipts) | Wave 1 |
| Wave 3 | Order-to-Cash | 06, 16 (AR) | Wave 1 |
| Wave 4 | Banking and Treasury (proposed MVP boundary) | 04 | Waves 2, 3 |
| Wave 5 | Inventory, Warehouse, Supply Chain | 07, 12 | Wave 2 |
| Wave 6 | Projects and Construction | 10, 15 | Waves 1 to 5 |
| Wave 7 | Assets and Budgeting | 13, 11 | Wave 1 |
| Wave 8 | HR and Payroll | 09 | Platform, Wave 1 |
| Wave 9 | Manufacturing and Quality | 08, 14 | Wave 5 |
| Wave 10 | Compliance, BI, Administration | 17, 02, 03 | All earlier waves |

Rationale recorded in the plan: finance first because every module posts into it; P2P and O2C generate most transactions; Treasury completes a sellable core.
The plan's duration estimates (about 6 to 18 months) are planning figures that assume a team the owner has not confirmed (D-05); they are not repeated here.

An independent audit proposed a different, finer task list (T-01 to T-33) with the same waves; the two are reconciled in [04](04-phases-and-task-tracking.md).
