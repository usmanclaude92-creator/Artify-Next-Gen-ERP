# Server-side approval workflow (T-14)

Status: **built on branch `feature/t14-approval-workflow`, one level only, migrations 0005 and 0006 not applied to any hosted database.** Evidence: VERIFIED (code and tests), PROPOSED, DECISION NEEDED.

## What exists (VERIFIED)
- Table `approval_requests` (migration 0005): one row per request for approval of a document (`documentType`, `documentId`, description, amount `numeric(18,3)`, currency), status `PENDING`, `APPROVED`, `REJECTED` or `CANCELLED`, who asked and who decided and when, a decision note. At most one open request per document (partial unique index). A database check keeps the decision columns consistent with the status. Never deleted.
- Row-level security (migration 0006), same model as T-09: a request is visible and writable only in the active, server-authorised company; it can be created only by the signed-in user for themselves and starts `PENDING`; only an open request can be updated; `afe_app` may update only the decision columns and has no DELETE.
- API (all need a company, `X-Company-Id`): `POST /v1/approvals` (needs CREATE, idempotent), `GET /v1/approvals` (needs VIEW, filter by status, cursor paging), `POST /v1/approvals/:id/approve`, `/reject` (reason required), `/cancel` (the requester only).
- Rules on every approval, from `decideApproval` and database state, never from the browser: same company, APPROVE permission, **never your own request** (maker and checker) and, for a journal, never a journal you created even when a colleague submitted it (also checked again when the journal is posted), an approval limit must exist and the amount must be within it. A rejection needs REJECT and cannot be your own request (cancel it instead). Two simultaneous decisions cannot both win: the update is guarded by `status = 'PENDING'`, the loser gets `409 approval_not_pending`.
- Every create and decision writes an `audit_log` row in the same transaction (`approval_request`: CREATE, APPROVE, REJECT, CANCEL).
- Tests: `apps/api/src/approvals.test.ts` (API: creation, validation, duplicates, self-approval, limit, permission, cross-company, race, reject, cancel, paging) and `rls.test.ts` (database level: isolation by tenant and company, forged writes, decided rows frozen, no delete, column-limited update). The rollback scripts are `apps/api/rollback/0006_approval_requests_rls.down.sql` and `0005_approval_requests.down.sql` (destructive, commented out).

## Not built, because the owner has not defined it (DECISION NEEDED, D-01)
| Item | Why it matters |
|---|---|
| Approval chains (several levels, parallel approvers, by amount band) and the approval matrix per document type | Today one approver within their limit decides everything |
| Delegation of authority and escalation / expiry of open requests | No time-based behaviour exists |
| Which currency an approval limit is in | **Proposed rule, built (D-26):** limits are in the company's base currency; a request in another currency is refused at approval time with `422 approval_currency_unsupported` (fail closed, rejecting and cancelling still work) until conversion is defined. Owner to confirm or choose conversion at a rate table |
| Who may reject, and whether rejection is limited by amount | Proposed here: REJECT permission, not your own request, no amount limit |
| Whether the requester role needs more than CREATE; roles for each document type | Uses the demo role catalogue in `packages/domain` |
| What happens to the document when its request is approved, rejected or cancelled | The owning module (Finance, Procurement) must react; no event layer exists yet (T-26). This API only records the decision |
| Notifications of pending approvals | Not built (T-11 alert routing is separate) |
| SoD rule sets beyond "not your own request" (conflicting roles) | `findRoleConflicts` exists in the domain package but is not wired to any route |

## Web app
Not changed. The approval screens (System Management workflows, matrices and the module inboxes) still use demo data; connecting them is a later slice and needs the decisions above.
