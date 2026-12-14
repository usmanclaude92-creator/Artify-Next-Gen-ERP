# 01. Vision, scope and product architecture

## Vision and purpose

| Statement | Level | Source |
| --- | --- | --- |
| AFE (Artify Financial Ecosystem, formerly "Artify Next Gen ERP") is a front-end prototype and demo of a full enterprise ERP suite of 17 modules. | VERIFIED | `CLAUDE.md` (Project purpose), `package.json` |
| Modules cover Finance, Procurement, Sales/CRM, Inventory, Manufacturing, HR, Projects, Budgeting, Supply Chain, Assets, Quality, Construction and Contracts (FIDIC/BOQ), Business Intelligence, Administration, Banking and Treasury, System Management, and Compliance/Risk/Audit. | VERIFIED | [02](02-module-hierarchy.md) |
| Regulatory focus is Oman: VAT, COSO and segregation of duties, 5C audit workpapers, Benford's Law fraud analytics; currency OMR with 3 decimals. | VERIFIED (as implemented) | `CLAUDE.md`, `src/utils/money.ts`, module 17 |
| The product is intended to become a production, multi-entity ERP. | PROPOSED | `docs/DEVELOPMENT_PLAN.md` title and section 3 |
| Target customers, pricing, packaging, the pilot customer and the MVP boundary. | DECISION NEEDED | [09](09-owner-decisions-register.md) D-04 |

No product vision statement, market definition or business case was found in the repository or its history. This
document therefore does not write one; the owner should supply it (D-01).

## Scope today

| Area | State | Level | Source |
| --- | --- | --- | --- |
| Web app | React 19, TypeScript 5.9, Vite 8, Tailwind 4 single-page app on Vercel at https://erp.artifysols.com. All 17 modules open; 795 routes resolve. | VERIFIED | audit reports 04, 11; `package.json` |
| Data | Every module runs on fictional in-browser seed data; nine stores also keep parts of their state in `localStorage` (`artify_*` keys). | VERIFIED | `CLAUDE.md`, audit report 03 |
| Backend | `apps/api` (Fastify, Drizzle, PostgreSQL) with endpoints for identity, companies, the audit log and system status. No web screen calls it. Not deployed. | VERIFIED | Phase 0 report sections 2 and 5 |
| Domain rules | `packages/domain`: exact decimal maths, approval and segregation-of-duties policy, gapless numbering. | VERIFIED | `packages/domain`, ADR 0001 |
| Finance posting rules | Validated, balanced, reversible postings exist **in the front-end store only** (T-02). | VERIFIED | `src/modules/finance/services/financeValidation.ts` |
| Integration between modules | None: 0 code imports cross a module boundary; navigation links are not integration. | VERIFIED | audit report 06 |
| Functions verified end to end on a server | 0 of 795 items. | VERIFIED | audit report 04 |

AFE is therefore a **demonstration of intended functionality**, not a working ERP. Its simulated AI is described in [08](08-ai-strategy.md).

## Out of scope until the owner decides

Real customer data, production tenants, payments, regulatory e-filing (VAT, WPS), payroll, and any AI that calls a model. These appear in the proposed plan only (Phases C to F of `docs/DEVELOPMENT_PLAN.md`).

## Product architecture

```mermaid
flowchart LR
  user[Browser user] --> web[Web app: React SPA on Vercel]
  web -->|today: none| api[AFE API: Fastify, not deployed]
  api --> db[(PostgreSQL: Supabase project Ecosystem, empty)]
  web --- mock[In-browser mock data per module]
```

- **Per-module shape (VERIFIED, `CLAUDE.md`):** `ModuleRunner` + `services/<module>Store.tsx` + `types/` + `components/<area>/` + `data/`; module runners registered in `src/navigation/moduleRegistry.ts`.
- **Navigation (VERIFIED):** Module → Functional Area → Process → Transaction (four levels), URL `/m/:module/:area/:process/:transaction`; route state is hand-rolled over the History API.
- **Data access (VERIFIED):** each store may read through a repository (`mock` default, `http` unused); only Finance has one.
- **Target architecture (PROPOSED):** a shared platform (tenancy, identity, calendar, currency, chart of accounts, posting engine, numbering, workflow, audit, attachments, notifications) under all modules, with the general ledger as the spine ([06](06-technology-architecture.md), `docs/DEVELOPMENT_PLAN.md` sections 3 to 5).
