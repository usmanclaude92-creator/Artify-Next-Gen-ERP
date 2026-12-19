# T-13 plan: Module 01 (System Management) on the API

Status: **PLAN for owner approval. No application code was written.** Reason: the first measurement shows the gap between the screens and the API is mostly business data model, which cannot be invented (rule: do not invent business rules). Evidence levels: VERIFIED (counted in code), PROPOSED, DECISION NEEDED.

## 1. Gap (VERIFIED)

| Item | Module 01 screens today | API today |
|---|---|---|
| Store | `systemManagementStore.tsx`, 2,974 lines, 44 `useState` collections persisted in `localStorage` (`artify_sm_*`) | none of it |
| Company | 84 fields (legal name, trading name, type, legal structure, CR and VAT numbers, capital, address, contacts, branding, attachments, groups and memberships) | 6 fields: `code`, `name`, `country`, `baseCurrency`, `status`, timestamps |
| Company routes | n/a | `GET/POST /v1/companies`, `PATCH /v1/companies/:id` |
| Audit trail | `AuditEvent` with user name and role, IP address, user agent, result (SUCCESS/FAILED/DENIED), module, previous and new value as text | `audit_log`: actor label, entity, entity id, action, before and after (JSON), request id; **no IP, user agent or result**; `GET /v1/audit-log` |
| Users, branches, departments, locations, operating units, groups | in the store | `users` and `memberships` tables exist; no routes; **no branch, department, location or group tables** (so T-09 branch isolation and T-08 branch context have nothing to bind to) |
| Fiscal years and posting periods, document sequences | in the store | `fiscal_periods` and `number_series` tables exist; no routes |
| Workflows, approval matrices, delegations, limits, SoD rules | in the store | `packages/domain` has approval and SoD rules; no tables or routes (T-14) |
| Security, password policy, sessions, integrations, backup config | in the store (demo) | none; password policy and sessions belong to the identity provider (D-03); backup state is a platform matter (T-11), so those screens should become read-only "managed by platform" views |

Consequence: a one-to-one move of all 44 collections is a large data-model project, not a repository swap.

## 2. Proposed slices (each small, mergeable, mock mode unchanged)

| Slice | Content | Needs from the owner |
|---|---|---|
| **T-13a Read companies** | `systemManagementRepository.ts` (mock and http, like Finance); http mode loads `/v1/companies` and maps to the screen's `Company` (the 6 API fields filled; every other field shown as "not held by the API" and kept local only in mock mode); store exposes `dataStatus`; tests for the mapper and for mock mode being unchanged | D-02 (an API host) to use it outside tests; nothing else |
| **T-13b Company master data model** | Decide which of the 84 fields are real master data; add them by migrations (statutory identifiers, address, contacts, capital) with validation, audit and RLS | **Field list and rules (Oman statutory requirements, CR and VAT number formats, uniqueness, who may edit)**; legal review |
| **T-13c Audit trail screen** (BUILT without storing IP or user agent: those columns stay empty; the result is SUCCESS because only committed changes are logged) | Map `audit_log` to the audit screen; extend the audit row with request metadata (IP, user agent, result) **only if the owner approves storing them** | Privacy decision (IP addresses and user agents are personal data; ties to D-18 and D-24a) |
| **T-13d Users, memberships, roles** | Routes and screens for users and memberships; invites through the identity provider | D-03, role catalogue, SoD rules |
| **T-13e Organisation structure** | New tables for branches, departments, locations, operating units, groups; RLS for branches (T-09 residual risk) | **Hierarchy rules** (can a branch belong to two companies, group membership rules); D-01 |
| **T-13f Periods and numbering** | Routes for fiscal years, posting periods, number series; period locks enforced server-side | Fiscal calendar rules, lock authority |
| **Out of T-13** | Workflows, approvals (T-14), integrations, security policy, sessions, backup screens | See T-14, D-03, T-11 |

Server state: the T-12 decision applies: TanStack Query is added in T-13a only if the http path needs caching beyond the store's one load (otherwise it waits for the first screen with paging, T-13c), lazy and in http mode only.

## 3. Rules for every slice
Mock mode stays the default and byte-for-byte the same for the demo; no `fetch` outside `dataSource.ts`; company scope sent with `scopeHeaders`; no real data in seed files; each migration reviewed and tested with the RLS tests (new tables added to the RLS list); the API decides permissions; `bun.lock` and the 200 KB initial budget kept.

## 4. Decisions needed before building beyond T-13a
D-02 (API host), D-03 (identity, roles), D-01 (hierarchy, field lists), D-18 and D-24a (IP and user-agent storage), the company master data field list and validation rules, and the fiscal calendar rules.


## 5. Built on develop (dev database only): users, roles, branches, fiscal periods

Routes: `POST /v1/users`, `PATCH /v1/users/:id`, `POST /v1/users/:id/memberships`, `POST /v1/users/:id/memberships/:companyId/remove`, `GET /v1/roles`, `GET/POST /v1/branches`, `PATCH /v1/branches/:id`; periods use the T-16b routes. Migrations 0052 (branches) and 0053 (policies and grants). Screens: `components/server/ServerAdminScreens.tsx` (http mode only). Defaults used until the owner decides (each to confirm):

- A-1 a branch belongs to one company, code unique per company; no locations, departments or operating units yet.
- A-2 roles are the fixed catalogue in `@artify/domain` (general, procure-to-pay, order-to-cash, treasury roles); no custom roles.
- A-3 users are created by an administrator, not invited by email; the sign-in id is linked afterwards and until then the account cannot sign in.
- A-4 an administrator cannot lock, disable or demote themselves; users are never deleted.
- A-5 branches are managed by an organisation administrator or anyone with ADMIN in the active company.
- A-6 branches are set inactive, never deleted; the server does not yet block closing a company with active branches.
- A-7 fiscal years are the twelve calendar months (D-31); close and reopen need POST and APPROVE, lock needs ADMIN and POST.
