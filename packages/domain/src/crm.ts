import { percentOf } from './p2p.ts';
import { sumDecimal } from './decimal.ts';

// CRM on the server (plan T-18g, docs/adr/0007-t18-order-to-cash-plan.md, defaults D-120 to D-123): leads, opportunities and
// activities. No ledger effect. Pure functions: the API feeds them database state and the database enforces the same moves.

export const LEAD_STATUSES = ['NEW', 'QUALIFIED', 'CONVERTED', 'DISQUALIFIED'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const OPPORTUNITY_STAGES = ['PROSPECTING', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'] as const;
export type OpportunityStage = (typeof OPPORTUNITY_STAGES)[number];
export const OPEN_OPPORTUNITY_STAGES: readonly OpportunityStage[] = ['PROSPECTING', 'PROPOSAL', 'NEGOTIATION'];

export const ACTIVITY_TYPES = ['CALL', 'MEETING', 'EMAIL', 'TASK'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/** Allowed lead moves (default D-121): NEW -> QUALIFIED -> CONVERTED; NEW or QUALIFIED -> DISQUALIFIED. The last two are final. */
const LEAD_MOVES: Record<LeadStatus, readonly LeadStatus[]> = {
  NEW: ['QUALIFIED', 'DISQUALIFIED'],
  QUALIFIED: ['CONVERTED', 'DISQUALIFIED'],
  CONVERTED: [],
  DISQUALIFIED: []
};

export function leadMoveErrors(from: LeadStatus, to: LeadStatus): string[] {
  if (LEAD_MOVES[from].includes(to)) return [];
  if (!LEAD_MOVES[from].length) return [`The lead is ${from.toLowerCase()}; it can no longer change (default D-121)`];
  return [`A ${from.toLowerCase()} lead cannot become ${to.toLowerCase()} (default D-121)`];
}

/** Open stages move freely among themselves; WON and LOST close the opportunity for good (default D-121). */
export function opportunityMoveErrors(from: OpportunityStage, to: OpportunityStage, hasCustomer: boolean): string[] {
  if (!OPEN_OPPORTUNITY_STAGES.includes(from)) return [`The opportunity is ${from.toLowerCase()}; it can no longer change (default D-121)`];
  if (to === 'WON' && !hasCustomer) return ['An opportunity is won only for a customer in the customer master (default D-121)'];
  return [];
}

export const probabilityErrors = (p: number): string[] => (Number.isInteger(p) && p >= 0 && p <= 100 ? [] : ['Probability is a whole percent from 0 to 100']);

export interface PipelineOpportunity {
  stage: OpportunityStage;
  amount: string;
  probability: number;
}

export interface PipelineStage {
  stage: OpportunityStage;
  count: number;
  amount: string;
  /** Amount × probability, each rounded to the currency's decimals. */
  weighted: string;
}

/** The pipeline by stage: count, amount and weighted amount (amount × probability %). Computed on request, never stored. */
export function pipelineByStage(opportunities: readonly PipelineOpportunity[], scale: number): PipelineStage[] {
  return OPPORTUNITY_STAGES.map(stage => {
    const list = opportunities.filter(o => o.stage === stage);
    return {
      stage,
      count: list.length,
      amount: sumDecimal(list.map(o => o.amount), scale),
      weighted: sumDecimal(list.map(o => percentOf(o.amount, String(o.probability), scale)), scale)
    };
  });
}
