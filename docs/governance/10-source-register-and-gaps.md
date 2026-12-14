# 10. Source register and gaps

## Sources used

| Source | Nature | Reliability for requirements |
| --- | --- | --- |
| `CLAUDE.md` | Working rules and architecture summary for contributors | Authoritative for how the code is built; not a business requirement |
| `docs/DEVELOPMENT_PLAN.md` | Plan, backlog, owner decisions list (written during development) | PROPOSED; not owner-approved |
| `docs/adr/0001-backend-stack.md` | Accepted decision for the first backend slice | Authoritative for those decisions; partly stale (hosting) |
| `docs/security/security-headers.md` | T-04 header policy | Authoritative for headers |
| `docs/audit/full-system/` (16 reports, 2026-12-14) | Independent audit with evidence log | VERIFIED findings as of its date; some findings since fixed (T-01, T-02, T-04) |
| `docs/phase-0/00-phase-0-inspection-report.md` | Repository, Vercel and Supabase inspection | VERIFIED as of 2026-12-14 |
| `docs/stack-modernisation/` | Dependency upgrade assessment and report | VERIFIED; npm-era sections superseded by Bun |
| `src/navigation/data/modules_*.ts` | The shipped hierarchy | VERIFIED as implemented; not proof of approval |
| Owner task briefs in the working sessions | Constraints and approvals | OWNER; quoted in [06](06-technology-architecture.md) |

## Searches for the original approved documents (all negative)

| Search | Result |
| --- | --- |
| Working tree, all local and remote branches, git history, deleted files: names and contents for the module hierarchy document (`Comprehensive_ERP_Module_Hierarchy-1.md`), the 18-phase roadmap, phase specifications, acceptance criteria, completion reports | Not found (audit report 15, check C-01); only a deleted AI Studio README |
| This task: repository and history re-checked; `git ls-files` for `hierarch*` and `roadmap*` | Only `src/navigation/erpHierarchy.ts` and the audit roadmap |
| This task: owner's Google Drive title search for "Comprehensive_ERP_Module_Hierarchy", "ERP Module Hierarchy", "Artify ERP", "AFE roadmap" | No results |

Not searched: the owner's email, other Drive wording, other storage. If the documents exist elsewhere, provide them (D-01).

## Gaps (documents and records that do not exist)

| Id | Gap | Where it is needed |
| --- | --- | --- |
| G-01 | Approved module hierarchy (so L2 to L4 names cannot be compared; audit H-3 says L3 is almost 1:1 with L2) | [02](02-module-hierarchy.md) |
| G-02 | Approved roadmap and phase definitions | [04](04-phases-and-task-tracking.md) |
| G-03 | Owner-approved acceptance criteria | [05](05-acceptance-criteria.md) |
| G-04 | Product vision, target market, business case | [01](01-vision-scope-product-architecture.md) |
| G-05 | Environment-variable reference, deploy and rollback runbook, `SECURITY.md`, `CONTRIBUTING.md` | [06](06-technology-architecture.md) |
| G-06 | ADR 0002 for fixed Vercel + Supabase infrastructure and API hosting | [06](06-technology-architecture.md) |
| G-07 | Role, permission, SoD and approval-chain requirements | [07](07-security-permissions-multitenancy.md) |
| G-08 | Module-to-module integration requirements (which documents, which accounts) | [03](03-module-dependencies-and-sequence.md) |

These gaps are deliberately not filled by this documentation set.

## Stale or conflicting statements found (reported, not changed)

| Where | Issue |
| --- | --- |
| `docs/DEVELOPMENT_PLAN.md` header and section 1 | "Status as of 2026-12-13, `main` at `69f012a`"; says Vitest has 37 tests and Vite 6-era facts; section 4.1 recommends a container host and an auth provider list that predate the Vercel + Supabase constraint |
| `docs/DEVELOPMENT_PLAN.md` section 9 (D1) | Names Gemini and `GEMINI_API_KEY` as the plan; no provider is decided (D-07) |
| `docs/adr/0001-backend-stack.md` | "Hosting: undecided" and container build target conflict with the owner constraint |
| `docs/phase-0/` section 2 | Says Vite 6; the app is on Vite 8 since the stack modernisation (dated report, intentionally unchanged) |
| `metadata.json` | AI Studio capability `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API`; no server-side Gemini exists |
| Repository root | Tracked folder `undefined/` (36 PNG files); `assets/.aistudio/` |

Fixing these is outside T-06's documentation-only scope; D-14 asks for approval.
