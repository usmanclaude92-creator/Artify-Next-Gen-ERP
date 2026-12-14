# 08. AI strategy and integration principles

## Current state (VERIFIED)

| Fact | Source |
| --- | --- |
| No AI model, AI SDK, AI key or AI network call exists in the application. The only code that calls `fetch` is the data-source seam. | audit report 08; `src/test/securityHeaders.test.ts` (network calls only in `dataSource.ts`) |
| Every "AI" feature (AI Command Center, five copilot modals, AI panels, scores, scans) is scripted text or computed from the sample data. | audit report 08 |
| The CSP allows no AI provider origin (`connect-src 'self'`). | `vercel.json` |
| On the **unmerged T-05 branch**: `@google/genai` removed; false claims such as "Gemini Flash 2.5" removed; every AI surface labelled "Demo · simulated"; `src/test/aiLabels.test.tsx` guards this. On `main` these claims may still be present until T-05 is approved. | T-05 branch |

## Strategy

The owner has not stated an AI strategy, provider, budget or use cases (D-07). The principles below come from the
proposed plan (Phase D) and the audit and are **PROPOSED**; the product decisions are DECISION NEEDED.

| # | Principle | Level |
| --- | --- | --- |
| 1 | **Honesty first.** Anything not backed by a live model is labelled as a demonstration. The label may be removed only for a feature that really calls a model. | VERIFIED rule on T-05 branch (`CLAUDE.md`) once merged |
| 2 | **No new AI integration or cost without owner approval.** | OWNER (task briefs) |
| 3 | **Server-side only.** Model calls go through a gateway in the API; keys never reach the browser; the CSP `connect-src` is extended only for the API origin. | PROPOSED |
| 4 | **Respect scope.** The assistant sees only what the signed-in user may see (company, role, SoD); context building is permission-checked. | PROPOSED |
| 5 | **Read first, draft second, never post.** Read-only answers and explanations first; drafts (vouchers, requisitions, emails) are for a human to review; a human approves any write. | PROPOSED |
| 6 | **Auditable.** Every AI request and action is logged to the audit trail with user, company, inputs reference and outcome. | PROPOSED |
| 7 | **Controlled cost and risk.** Per-user rate limits, per-tenant cost limits, redaction rules, an evaluation set per use case, and a visible "AI-generated, needs review" marker. | PROPOSED (audit report 08 section 6) |
| 8 | **Data protection.** No customer data is used to train models; no data crosses companies or tenants; provider choice and region comply with the data-residency decision. | PROPOSED; D-06 |

## Proposed sequence (not started)

Plan Phase D / task T-28: gateway → read-only assistant → explain and summarise → drafting → anomaly detection (duplicate
invoices, Benford checks) → replace simulated copilots module by module. It depends on sign-in (T-07), workflow/audit
(T-14) and the ledger (T-16), because a permission-aware assistant needs real permissions and real data.

## Decisions needed

Provider and model (the plan names Gemini; it is not a decision), budget, which use cases come first, whether
customer data may leave the region, and the review policy for AI drafts: D-07.
