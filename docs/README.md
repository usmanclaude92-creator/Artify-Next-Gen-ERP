# AFE documentation index

Artify Financial Ecosystem (AFE). Start here. Evidence levels (VERIFIED, OWNER, INFERRED, PROPOSED, DECISION NEEDED) are defined in
[governance/00](governance/00-governance-overview-and-conventions.md); read them before relying on any statement.

## Governance and architecture (T-06)

| Document | Question it answers |
| --- | --- |
| [00 Overview and conventions](governance/00-governance-overview-and-conventions.md) | How to read these documents |
| [01 Vision, scope, product architecture](governance/01-vision-scope-product-architecture.md) | What is AFE, and what is it today? |
| [02 Module hierarchy](governance/02-module-hierarchy.md) · [02a Level 4](governance/02a-module-hierarchy-level-4.md) | Which modules, areas, processes, transactions exist? (generated) |
| [03 Dependencies and sequence](governance/03-module-dependencies-and-sequence.md) | What depends on what; what is built in which order? |
| [04 Phases and task tracking](governance/04-phases-and-task-tracking.md) | Which phases exist; what is the status of T-01 to T-33? |
| [05 Acceptance criteria](governance/05-acceptance-criteria.md) | When is something accepted? |
| [06 Technology architecture](governance/06-technology-architecture.md) | Stack, Vercel, Supabase PostgreSQL, ADRs |
| [07 Security, permissions, multi-tenancy](governance/07-security-permissions-multitenancy.md) | Principles and current state |
| [08 AI strategy](governance/08-ai-strategy.md) | What AI exists (simulated) and the principles for real AI |
| [09 Owner decisions register](governance/09-owner-decisions-register.md) | What is waiting on the owner |
| [10 Source register and gaps](governance/10-source-register-and-gaps.md) | What was searched, what is missing, what is stale |

## Existing documents

| Document | Type |
| --- | --- |
| [../CLAUDE.md](../CLAUDE.md) | Rules for working in the codebase (authoritative for engineering conventions) |
| [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) | Proposed plan and backlog (not owner-approved) |
| [adr/0001-backend-stack.md](adr/0001-backend-stack.md) | Architecture decision record |
| [adr/0002-frontend-router-forms-query.md](adr/0002-frontend-router-forms-query.md) | Front-end router, forms and server-state decisions, proposed (T-12) |
| [adr/0003-module-01-on-the-api-plan.md](adr/0003-module-01-on-the-api-plan.md) | Module 01 (System Management) on the API: gap analysis and slices (T-13 plan) |
| [adr/0004-t15-url-screens-plan.md](adr/0004-t15-url-screens-plan.md) | T-15: which process and transaction URLs render their own screen, and options |
| [adr/0005-t16-finance-on-the-database-plan.md](adr/0005-t16-finance-on-the-database-plan.md) | T-16: Finance on the database, assessment, slices and owner questions; T-16a built |
| [adr/0006-t17-procure-to-pay-plan.md](adr/0006-t17-procure-to-pay-plan.md) | T-17: Procure-to-Pay assessment, data model, matching and posting rules, owner questions (proposed) |
| [adr/0007-t18-order-to-cash-plan.md](adr/0007-t18-order-to-cash-plan.md) | T-18: Order-to-Cash assessment and plan, owner questions S-1 to S-18; T-18a built (section 15, defaults D-89 to D-99), T-18b web (section 16, D-100), T-18c receipts and aging (section 17, D-101 to D-105), T-18d credit notes (section 18, D-106 to D-110), T-18e quotations (section 19, D-111 to D-115), T-18f dunning and statements (section 20, D-116 to D-119), T-18g CRM (section 21, D-120 to D-123), T-18h foreign-currency sales (section 22, D-124 to D-128) |
| [adr/0008-t19-banking-treasury-plan.md](adr/0008-t19-banking-treasury-plan.md) | T-19: Banking & Treasury (Wave 4) assessment and plan, owner questions BT-1 to BT-20; T-19a and T-19b approved and built (D-129 to D-147), T-19c to T-19j PROPOSED |
| [security/security-headers.md](security/security-headers.md) | Production security headers (T-04) |
| [security/tenant-isolation-rls.md](security/tenant-isolation-rls.md) | Tenant and company isolation with row-level security, review and proposed migration (T-09) |
| [security/tenant-isolation-rls-rehearsal.md](security/tenant-isolation-rls-rehearsal.md) | Readiness package for the scratch Supabase rehearsal of migration 0003 (T-09, not yet run) |
| [security/api-rate-limiting.md](security/api-rate-limiting.md) | API rate limits and trusted proxy setting (T-10) |
| [security/approval-workflow.md](security/approval-workflow.md) | Server-side approval workflow: rules, tests and open decisions (T-14) |
| [operations/monitoring-backup-recovery.md](operations/monitoring-backup-recovery.md) | Monitoring, backups, recovery and retention: audit, proposal, risks (T-11) |
| [operations/disaster-recovery-runbook.md](operations/disaster-recovery-runbook.md) | Draft restore and disaster recovery runbook with drill (T-11) |
| [operations/incident-log-template.md](operations/incident-log-template.md) | Incident log template (T-11) |
| [operations/owner-approval-checklist.md](operations/owner-approval-checklist.md) | Owner approval checklist for D-15 to D-24 (T-11) |
| [operations/supabase-pro-backup-proposal.md](operations/supabase-pro-backup-proposal.md) | Supabase Pro and standard backup proposal, costs and limits (T-11, not activated) |
| [operations/restore-drill-procedure.md](operations/restore-drill-procedure.md) | Disposable restore drill procedure, test data only (T-11, not run) |
| [security/authentication.md](security/authentication.md) | Authentication, sessions and server-side authorisation (T-07, dormant) |
| [phase-0/00-phase-0-inspection-report.md](phase-0/00-phase-0-inspection-report.md) | Repository, Vercel and Supabase inspection, 2026-12-14 |
| [audit/full-system/00-complete-audit-report.md](audit/full-system/00-complete-audit-report.md) | Independent audit, 2026-12-14 (reports 01 to 15 in the same folder) |
| [stack-modernisation/01-compatibility-assessment.md](stack-modernisation/01-compatibility-assessment.md), [02-stage-two-report.md](stack-modernisation/02-stage-two-report.md) | Dependency upgrade record |

## Checks

`npm test` runs `src/test/docsConsistency.test.ts`: every relative link in `docs/` and the root markdown files resolves, the
generated hierarchy files match the code, module codes, counts and phase labels quoted in the governance documents match
the code, and every decision id cited exists in the register. Regenerate the hierarchy with
`cd apps/api && npx tsx ../../scripts/generate-hierarchy-doc.ts`.
