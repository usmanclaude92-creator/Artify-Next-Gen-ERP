# 08 — AI Architecture Audit

Audit date: 2026-12-14.

## 1. Headline

**No AI or model call exists anywhere in the product.** Every AI experience is a user-interface shell that matches keywords and returns canned text after a timer. Under the audit rules, these are classified **UI-only**, not working or partial AI.

## 2. Evidence

| Check | Result | Method |
| --- | --- | --- |
| Import of an AI SDK | `@google/genai` is listed in `package.json` dependencies but imported by **0 files** in `src`, `apps`, `packages` | Search for `@google/genai`, `GoogleGenAI`, `generativelanguage` (C-12) |
| Outbound model request | None. Only Finance uses `fetchJson`, and only to the (undeployed) API | Import/usage scan |
| Server-side AI route | None; the API has 7 routes, none AI-related | `apps/api` route list |
| API key handling | No key in source or bundle; `.env*` ignored except `.env.example`; `metadata.json` declares `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API` (an AI Studio capability flag), which nothing uses | File scan |
| Prompt, context or retrieval layer | None | Search |
| Cost, quota, logging, evaluation | None | Search |

## 3. The AI experiences, individually

| Experience | File | Behaviour observed in source | Classification |
| --- | --- | --- | --- |
| AI Command Center (route `/ai`) | `src/components/pages/AICommandCenterView.tsx` | Static dashboards and a chat box that answers by keyword `includes()` with preset text after `setTimeout` | UI-only |
| Quality AI Copilot | `quality/components/ai/QualityAICopilotModal.tsx` | Keyword match, canned reply; label "Gemini QMS Core" (line 92) | UI-only; label implies a model that is not called |
| SCM AI Assistant | `scm/components/ai/ScmAIAssistantModal.tsx` | Same pattern | UI-only |
| Assets AI Assistant | `assets/components/ai/AssetAIAssistantModal.tsx` | Same pattern | UI-only |
| Budget AI Assistant | `budgeting/components/ai/BudgetAIAssistantModal.tsx` | Same pattern; label "Gemini Flash 2.5" (line 100) | UI-only; misleading label |
| Construction AI Copilot | `construction/components/ai/ConstructionAICopilotModal.tsx` | Same pattern | UI-only |
| BI Explainability modal | `business-intelligence/components/common/ExplainabilityModal.tsx` | Static explanation text | UI-only |
| Compliance "AI Fraud Anomaly" / Benford's Law | Compliance module views | Digit-frequency computed from sample numbers on the client; this is a statistical calculation, not AI | Classified as analytics; computation not validated against a reference |
| Other module "AI" mentions in navigation labels | `src/navigation/data/modules_*.ts` | Navigation text only | Planned |

**Four-way classification of AI capability:** Working AI 0; Partially working AI 0; UI-only 7 experiences (6 assistants/copilots plus the BI explainability modal); Planned only: remaining AI-named navigation entries.

## 4. Control questions from the brief

| Question | Finding |
| --- | --- |
| Are real model calls made? | No |
| Is AI called from the browser with a key? | No key exists; also no call exists. Plan correctly requires a server-side route |
| Is AI output grounded in ERP data? | No retrieval or data access; replies are static |
| Are AI actions permission-checked and audited? | Not applicable (no actions); no framework exists for it |
| Is sensitive data prevented from leaving the system? | Not applicable; no redaction or data-minimisation layer designed |
| Can AI post or change financial records? | No (cannot); the future design must forbid autonomous posting and require human approval |
| Are users told the output is simulated? | Partly. The assistants are not marked as demo; two name a specific model, which is inaccurate (F-008) |
| Evaluation, cost and rate controls | None |

## 5. Risks

1. **Misrepresentation:** labels "Gemini QMS Core" and "Gemini Flash 2.5" and the `majorCapabilities` flag suggest a working integration. A demo audience or buyer could be misled (F-008, P1).
2. **Future data exposure:** when real calls are added, tenant data could leave the system without a policy. A design is required before the first call (roadmap T-28); the misleading labels are removed first (T-05).
3. **Unused dependency:** `@google/genai` drags protobufjs/ws advisories into `bun audit` (F-018) while providing no function.

## 6. What a valid first AI slice needs (for planning only)

A server-side route in `apps/api` (key from the environment, never the client); tenant-scoped, permission-checked context building; redaction rules; per-tenant rate and cost limits; request/response logging to `audit_log`; an evaluation set per use case; a visible "AI-generated, needs review" marker; no write access except through the normal approval workflow.
