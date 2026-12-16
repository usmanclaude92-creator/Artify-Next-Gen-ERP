import { z } from 'zod';
import type { Database } from '../db/connect.ts';
import { crmActivityType, crmLeadStatus, crmOpportunityStage } from '../db/schema.ts';
import { o2cCompany } from '../o2c/common.ts';
import { completeActivity, convertLead, createActivity, createLead, createOpportunity, disqualifyLead, getLead, getOpportunityDto, leadDto, listActivities, listLeads, listOpportunities, loseOpportunity, pipeline, qualifyLead, updateLead, updateOpportunity, winOpportunity } from '../o2c/crm.ts';
import { defineRoute } from '../route.ts';
import { idParams, isoDate } from './finance.ts';

// Plan T-18g (docs/adr/0007-t18-order-to-cash-plan.md, defaults D-120 to D-123): CRM leads, opportunities, activities and the
// pipeline. No ledger effect. Reading needs `view` in sales; changes need `crm.manage` and, on someone else's record, `crm.supervise`.

const TAG = 'CRM';
const money = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use an amount with at most 3 decimals, for example 1000.000');
const text = (max: number) => z.string().trim().max(max);
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const stageEnum = z.enum(crmOpportunityStage.enumValues);

const leadInput = z.object({
  organisation: text(200).min(1),
  contactName: text(120).min(1),
  contactEmail: z.union([z.email().max(200), z.literal('')]).optional(),
  contactPhone: text(40).optional(),
  source: text(60).optional(),
  estimatedValue: money.optional(),
  notes: text(1000).optional()
});
const leadSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  organisation: z.string(),
  contactName: z.string(),
  contactEmail: z.string(),
  contactPhone: z.string(),
  source: z.string(),
  estimatedValue: z.string(),
  status: z.enum(crmLeadStatus.enumValues),
  notes: z.string(),
  opportunityId: z.uuid().nullable(),
  disqualifyReason: z.string().nullable(),
  createdByLabel: z.string(),
  createdAt: z.string()
});

const opportunityFields = {
  title: text(200).min(1),
  customerId: z.uuid().nullable().optional(),
  prospectName: text(200).optional(),
  amount: money.optional(),
  probability: z.number().int().min(0).max(100).optional(),
  stage: stageEnum.optional(),
  expectedCloseDate: isoDate.nullable().optional(),
  quotationId: z.uuid().nullable().optional()
};
const opportunityInput = z.object(opportunityFields);
const opportunitySchema = z.object({
  id: z.uuid(),
  number: z.string(),
  title: z.string(),
  customerId: z.uuid().nullable(),
  customerName: z.string().nullable(),
  prospectName: z.string(),
  leadId: z.uuid().nullable(),
  leadNumber: z.string().nullable(),
  currency: z.string(),
  amount: z.string(),
  probability: z.number().int(),
  stage: stageEnum,
  expectedCloseDate: z.string().nullable(),
  quotationId: z.uuid().nullable(),
  quotationNumber: z.string().nullable(),
  lostReason: z.string().nullable(),
  closedOn: z.string().nullable(),
  createdByLabel: z.string()
});

const activitySchema = z.object({
  id: z.uuid(),
  activityType: z.enum(crmActivityType.enumValues),
  subject: z.string(),
  dueDate: z.string(),
  leadId: z.uuid().nullable(),
  leadNumber: z.string().nullable(),
  opportunityId: z.uuid().nullable(),
  opportunityNumber: z.string().nullable(),
  customerId: z.uuid().nullable(),
  customerName: z.string().nullable(),
  completedOn: z.string().nullable(),
  outcome: z.string(),
  overdue: z.boolean(),
  createdByLabel: z.string()
});

export const crmRoutes = (_db: Database) => [
  // ---------- leads ----------
  defineRoute({
    method: 'get',
    url: '/v1/crm/leads',
    tag: TAG,
    summary: 'Leads of the active company, newest first',
    auth: 'user',
    query: z.object({ status: z.enum(crmLeadStatus.enumValues).optional() }),
    success: { status: 200, schema: z.object({ data: z.array(leadSchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listLeads(db, o2cCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/crm/leads/:id',
    tag: TAG,
    summary: 'A lead',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: leadSchema },
    handler: async ({ session, db, params }) => leadDto(await getLead(db, o2cCompany(session, 'view'), params.id))
  }),
  defineRoute({
    method: 'post',
    url: '/v1/crm/leads',
    tag: TAG,
    summary: 'Record a lead with the minimal fields of D-120; contact details stay out of the audit log (D-122)',
    auth: 'user',
    idempotent: true,
    body: leadInput,
    success: { status: 201, schema: leadSchema },
    handler: async ({ session, db, body }) => createLead(db, session, o2cCompany(session, 'crm.manage'), body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/crm/leads/:id',
    tag: TAG,
    summary: 'Change an open lead (its creator or a sales manager, D-123)',
    auth: 'user',
    params: idParams,
    body: leadInput.partial(),
    success: { status: 200, schema: leadSchema },
    handler: async ({ session, db, params, body }) => updateLead(db, session, o2cCompany(session, 'crm.manage'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/crm/leads/:id/qualify',
    tag: TAG,
    summary: 'Qualify a new lead',
    auth: 'user',
    idempotent: true,
    params: idParams,
    success: { status: 200, schema: leadSchema },
    handler: async ({ session, db, params }) => qualifyLead(db, session, o2cCompany(session, 'crm.manage'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/crm/leads/:id/disqualify',
    tag: TAG,
    summary: 'Disqualify an open lead with a reason; it is kept, never deleted (D-122)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: leadSchema },
    handler: async ({ session, db, params, body }) => disqualifyLead(db, session, o2cCompany(session, 'crm.manage'), params.id, body.reason)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/crm/leads/:id/convert',
    tag: TAG,
    summary: 'Convert a qualified lead into one opportunity (for a customer of the master, or for the lead as a prospect)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: opportunityInput.partial(),
    success: { status: 200, schema: z.object({ lead: leadSchema, opportunity: opportunitySchema }) },
    handler: async ({ session, db, params, body }) => convertLead(db, session, o2cCompany(session, 'crm.manage'), params.id, body)
  }),

  // ---------- opportunities ----------
  defineRoute({
    method: 'get',
    url: '/v1/crm/opportunities',
    tag: TAG,
    summary: 'Opportunities of the active company, newest first',
    auth: 'user',
    query: z.object({ stage: stageEnum.optional(), customerId: z.uuid().optional() }),
    success: { status: 200, schema: z.object({ data: z.array(opportunitySchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listOpportunities(db, o2cCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'get',
    url: '/v1/crm/pipeline',
    tag: TAG,
    summary: 'The pipeline by stage: count, amount and amount weighted by probability (computed, never stored)',
    auth: 'user',
    success: {
      status: 200,
      schema: z.object({ currency: z.string(), stages: z.array(z.object({ stage: stageEnum, count: z.number().int(), amount: z.string(), weighted: z.string() })) })
    },
    handler: async ({ session, db }) => pipeline(db, o2cCompany(session, 'view'))
  }),
  defineRoute({
    method: 'get',
    url: '/v1/crm/opportunities/:id',
    tag: TAG,
    summary: 'An opportunity',
    auth: 'user',
    params: idParams,
    success: { status: 200, schema: opportunitySchema },
    handler: async ({ session, db, params }) => getOpportunityDto(db, o2cCompany(session, 'view'), params.id)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/crm/opportunities',
    tag: TAG,
    summary: 'Open an opportunity for a customer or a named prospect',
    auth: 'user',
    idempotent: true,
    body: opportunityInput,
    success: { status: 201, schema: opportunitySchema },
    handler: async ({ session, db, body }) => createOpportunity(db, session, o2cCompany(session, 'crm.manage'), body)
  }),
  defineRoute({
    method: 'patch',
    url: '/v1/crm/opportunities/:id',
    tag: TAG,
    summary: 'Change an open opportunity: stage among the open ones, amount, probability, dates (creator or sales manager, D-123)',
    auth: 'user',
    params: idParams,
    body: opportunityInput.partial(),
    success: { status: 200, schema: opportunitySchema },
    handler: async ({ session, db, params, body }) => updateOpportunity(db, session, o2cCompany(session, 'crm.manage'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/crm/opportunities/:id/win',
    tag: TAG,
    summary: 'Close an opportunity as won; it needs a customer of the master (D-121)',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: z.object({ customerId: z.uuid().optional(), quotationId: z.uuid().optional() }),
    success: { status: 200, schema: opportunitySchema },
    handler: async ({ session, db, params, body }) => winOpportunity(db, session, o2cCompany(session, 'crm.manage'), params.id, body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/crm/opportunities/:id/lose',
    tag: TAG,
    summary: 'Close an opportunity as lost, with a reason',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: reasonBody,
    success: { status: 200, schema: opportunitySchema },
    handler: async ({ session, db, params, body }) => loseOpportunity(db, session, o2cCompany(session, 'crm.manage'), params.id, body.reason)
  }),

  // ---------- activities ----------
  defineRoute({
    method: 'get',
    url: '/v1/crm/activities',
    tag: TAG,
    summary: 'Activities of the active company by due date',
    auth: 'user',
    query: z.object({
      open: z.enum(['true', 'false']).optional().transform(v => v === 'true'),
      leadId: z.uuid().optional(),
      opportunityId: z.uuid().optional(),
      customerId: z.uuid().optional()
    }),
    success: { status: 200, schema: z.object({ data: z.array(activitySchema) }) },
    handler: async ({ session, db, query }) => ({ data: await listActivities(db, o2cCompany(session, 'view'), query) })
  }),
  defineRoute({
    method: 'post',
    url: '/v1/crm/activities',
    tag: TAG,
    summary: 'Plan a call, meeting, e-mail or task about a lead, an opportunity or a customer',
    auth: 'user',
    idempotent: true,
    body: z.object({
      activityType: z.enum(crmActivityType.enumValues),
      subject: text(200).min(1),
      dueDate: isoDate,
      leadId: z.uuid().optional(),
      opportunityId: z.uuid().optional(),
      customerId: z.uuid().optional()
    }),
    success: { status: 201, schema: activitySchema },
    handler: async ({ session, db, body }) => createActivity(db, session, o2cCompany(session, 'crm.manage'), body)
  }),
  defineRoute({
    method: 'post',
    url: '/v1/crm/activities/:id/complete',
    tag: TAG,
    summary: 'Complete an activity with its outcome; it is then kept as it was',
    auth: 'user',
    idempotent: true,
    params: idParams,
    body: z.object({ outcome: text(1000) }),
    success: { status: 200, schema: activitySchema },
    handler: async ({ session, db, params, body }) => completeActivity(db, session, o2cCompany(session, 'crm.manage'), params.id, body.outcome)
  })
];
