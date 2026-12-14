# 00. Governance overview and conventions

Status date: 2026-12-14 · `main` at `dbca261` · Owner approval of this document set: **pending**

This folder is the governance and architecture record for the Artify Financial Ecosystem (AFE). The index of every
document is [docs/README.md](../README.md).

## Evidence levels

Every statement in these documents carries one of four levels. Where a table has a column called *Level*, it uses these tags.

| Tag | Meaning | How to rely on it |
| --- | --- | --- |
| **VERIFIED** | Confirmed in the repository, in a test or tool run, or in a read-only inspection of a live system. The source is named. | Safe to build on. Re-check if the source changes. |
| **OWNER** | Stated by the owner as an instruction or constraint (for example in a task brief). Not yet recorded in an approved repository document. | Binding until the owner says otherwise; should be turned into an ADR. |
| **INFERRED** | Concluded from verified facts, but not stated by anyone with authority. | Treat as a working assumption; confirm before depending on it. |
| **PROPOSED** | A recommendation made in a plan or report (for example `docs/DEVELOPMENT_PLAN.md`). Nobody with authority has approved it. | A candidate, not a requirement. |
| **DECISION NEEDED** | An open question only the owner can answer. Listed in [09](09-owner-decisions-register.md). | Work that depends on it is blocked or provisional. |

## Rules for these documents

1. **No invented requirements.** Business functions, rules and acceptance criteria that are not in a source document are marked PROPOSED or DECISION NEEDED, never VERIFIED.
2. **The code is evidence of what exists, not of what was approved.** The module hierarchy shipped in the app is recorded as it is; it is not treated as the approved hierarchy ([10](10-source-register-and-gaps.md)).
3. **One home per fact.** Technical rules live in `CLAUDE.md` and the ADRs; this folder summarises and links, it does not fork them. If a summary and its source disagree, the source wins and the summary is a defect to fix.
4. **Generated files are not edited by hand.** [02](02-module-hierarchy.md) and [02a](02a-module-hierarchy-level-4.md) are generated from the code; `src/test/docsConsistency.test.ts` fails when they drift.
5. **Dated records stay dated.** `docs/audit/`, `docs/phase-0/` and `docs/stack-modernisation/` are point-in-time reports. They are not rewritten; later documents say where they have been superseded.
6. **Change control.** A change to scope, phases, acceptance criteria, infrastructure or AI use needs an owner decision recorded in [09](09-owner-decisions-register.md) (and an ADR in `docs/adr/` for architecture).

## Document map

| # | Document | Purpose |
| --- | --- | --- |
| 00 | this file | Conventions and evidence levels |
| 01 | [Vision, scope and product architecture](01-vision-scope-product-architecture.md) | What AFE is and is not, today |
| 02 / 02a | [Module hierarchy](02-module-hierarchy.md), [level 4](02a-module-hierarchy-level-4.md) | The 17 modules and 795 items as shipped |
| 03 | [Module dependencies and sequence](03-module-dependencies-and-sequence.md) | What depends on what; proposed build order |
| 04 | [Phases and task tracking](04-phases-and-task-tracking.md) | The phase systems in use and the T-01 to T-33 register |
| 05 | [Acceptance criteria](05-acceptance-criteria.md) | Functional and technical criteria and their approval status |
| 06 | [Technology architecture](06-technology-architecture.md) | Vercel, Supabase PostgreSQL and the existing stack |
| 07 | [Security, permissions and multi-tenancy](07-security-permissions-multitenancy.md) | Principles and current state |
| 08 | [AI strategy](08-ai-strategy.md) | What exists, what is simulated, principles for real AI |
| 09 | [Owner decisions register](09-owner-decisions-register.md) | Everything waiting on the owner |
| 10 | [Source register and gaps](10-source-register-and-gaps.md) | What was searched, what is missing |
