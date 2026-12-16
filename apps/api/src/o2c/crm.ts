import { and, asc, desc, eq, isNull, type SQL } from 'drizzle-orm';
import { leadMoveErrors, opportunityMoveErrors, pipelineByStage, probabilityErrors, type LeadStatus, type OpportunityStage } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { crmActivities, crmLeads, crmOpportunities, customers, salesQuotations } from '../db/schema.ts';
import { forbidden, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, canDo, o2cAudit, o2cRefused, today, yearOf } from './common.ts';

// CRM on the server (plan T-18g, docs/adr/0007-t18-order-to-cash-plan.md, defaults D-120 to D-123): leads, opportunities and
// activities, with no ledger effect. A lead keeps only the minimal fields of D-120; its contact details never enter the audit log
// (D-122). A record is changed by the person who created it or by a crm.supervise holder (D-123); nothing is deleted (D-122).

type Lead = typeof crmLeads.$inferSelect;
type Opportunity = typeof crmOpportunities.$inferSelect;
type Activity = typeof crmActivities.$inferSelect;

export interface LeadInput {
  organisation: string;
  contactName: string;
  contactEmail?: string | undefined;
  contactPhone?: string | undefined;
  source?: string | undefined;
  estimatedValue?: string | undefined;
  notes?: string | undefined;
}

export interface OpportunityInput {
  title: string;
  customerId?: string | null | undefined;
  prospectName?: string | undefined;
  amount?: string | undefined;
  probability?: number | undefined;
  stage?: OpportunityStage | undefined;
  expectedCloseDate?: string | null | undefined;
  quotationId?: string | null | undefined;
}

export interface ActivityInput {
  activityType: 'CALL' | 'MEETING' | 'EMAIL' | 'TASK';
  subject: string;
  dueDate: string;
  leadId?: string | undefined;
  opportunityId?: string | undefined;
  customerId?: string | undefined;
}

/** Only the creator, or a crm.supervise holder, changes a CRM record (default D-123). */
function mayChange(session: Session, row: { createdBy: string; createdByLabel: string }, what: string) {
  if (row.createdBy !== session.user.id && !canDo(session, 'crm.supervise')) throw forbidden('not_owner', `Only ${row.createdByLabel}, who created ${what}, or a sales manager can change it (default D-123)`);
}

// ---------- leads ----------

export const leadDto = (l: Lead) => ({
  id: l.id,
  number: l.number,
  organisation: l.organisation,
  contactName: l.contactName,
  contactEmail: l.contactEmail,
  contactPhone: l.contactPhone,
  source: l.source,
  estimatedValue: l.estimatedValue,
  status: l.status,
  notes: l.notes,
  opportunityId: l.opportunityId,
  disqualifyReason: l.disqualifyReason,
  createdByLabel: l.createdByLabel,
  createdAt: l.createdAt.toISOString()
});

/** What the audit log keeps of a lead: everything but the contact's name, e-mail and phone (default D-122). */
const leadAudit = (l: Lead) => {
  const { contactName, contactEmail, contactPhone, ...rest } = leadDto(l);
  const recorded = (v: string) => (v ? '(recorded)' : '');
  return { ...rest, contactName: recorded(contactName), contactEmail: recorded(contactEmail), contactPhone: recorded(contactPhone) };
};

export async function getLead(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(crmLeads).where(and(eq(crmLeads.id, id), eq(crmLeads.companyId, companyId)));
  const [l] = lock ? await query.for('update') : await query;
  if (!l) throw notFound('Lead');
  return l;
}

export async function listLeads(db: Database, companyId: string, query: { status?: LeadStatus | undefined }) {
  const where: SQL[] = [eq(crmLeads.companyId, companyId)];
  if (query.status) where.push(eq(crmLeads.status, query.status));
  return (await db.select().from(crmLeads).where(and(...where)).orderBy(desc(crmLeads.createdAt))).map(leadDto);
}

export async function createLead(db: Database, session: Session, companyId: string, input: LeadInput) {
  return db.transaction(async tx => {
    const number = await allocateNumber(tx, companyId, 'LEAD', yearOf(today()));
    const [l] = await tx
      .insert(crmLeads)
      .values({
        tenantId: session.tenantId,
        companyId,
        number,
        organisation: input.organisation,
        contactName: input.contactName,
        contactEmail: input.contactEmail ?? '',
        contactPhone: input.contactPhone ?? '',
        source: input.source ?? '',
        estimatedValue: input.estimatedValue ?? '0',
        notes: input.notes ?? '',
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    await o2cAudit(tx, session, companyId, 'crm_lead', l!.id, 'CREATE', null, leadAudit(l!));
    return leadDto(l!);
  });
}

async function changeLead(db: Database, session: Session, companyId: string, id: string, action: string, change: (l: Lead) => Partial<Lead> | Promise<Partial<Lead>>) {
  return db.transaction(async tx => {
    const before = await getLead(tx, companyId, id, true);
    mayChange(session, before, before.number);
    const set = await change(before);
    if (set.status && set.status !== before.status) {
      const errors = leadMoveErrors(before.status, set.status);
      if (errors.length) throw o2cRefused(errors);
    } else if (before.status === 'CONVERTED' || before.status === 'DISQUALIFIED') {
      throw o2cRefused(leadMoveErrors(before.status, 'NEW'));
    }
    const [after] = await tx.update(crmLeads).set(set).where(eq(crmLeads.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'crm_lead', id, action, leadAudit(before), leadAudit(after!));
    return leadDto(after!);
  });
}

export const updateLead = (db: Database, session: Session, companyId: string, id: string, input: Partial<LeadInput>) =>
  changeLead(db, session, companyId, id, 'UPDATE', () => ({
    ...(input.organisation !== undefined && { organisation: input.organisation }),
    ...(input.contactName !== undefined && { contactName: input.contactName }),
    ...(input.contactEmail !== undefined && { contactEmail: input.contactEmail }),
    ...(input.contactPhone !== undefined && { contactPhone: input.contactPhone }),
    ...(input.source !== undefined && { source: input.source }),
    ...(input.estimatedValue !== undefined && { estimatedValue: input.estimatedValue }),
    ...(input.notes !== undefined && { notes: input.notes })
  }));

export const qualifyLead = (db: Database, session: Session, companyId: string, id: string) => changeLead(db, session, companyId, id, 'QUALIFY', () => ({ status: 'QUALIFIED' }));

export const disqualifyLead = (db: Database, session: Session, companyId: string, id: string, reason: string) =>
  changeLead(db, session, companyId, id, 'DISQUALIFY', () => ({ status: 'DISQUALIFIED', disqualifyReason: reason }));

/** Convert a qualified lead into one opportunity (for a customer of the master, or for the lead's organisation as a prospect). */
export async function convertLead(db: Database, session: Session, companyId: string, id: string, input: Partial<OpportunityInput>) {
  return db.transaction(async tx => {
    const lead = await getLead(tx, companyId, id, true);
    mayChange(session, lead, lead.number);
    const errors = leadMoveErrors(lead.status, 'CONVERTED');
    if (errors.length) throw o2cRefused(errors);
    const opportunity = await insertOpportunity(tx, session, companyId, {
      title: input.title ?? `${lead.organisation}: ${lead.number}`,
      customerId: input.customerId ?? null,
      prospectName: input.customerId ? '' : lead.organisation,
      amount: input.amount ?? lead.estimatedValue,
      probability: input.probability,
      stage: input.stage,
      expectedCloseDate: input.expectedCloseDate ?? null,
      leadId: lead.id
    });
    const [after] = await tx.update(crmLeads).set({ status: 'CONVERTED', opportunityId: opportunity.id }).where(eq(crmLeads.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'crm_lead', id, 'CONVERT', leadAudit(lead), leadAudit(after!));
    return { lead: leadDto(after!), opportunity };
  });
}

// ---------- opportunities ----------

async function opportunityDto(db: Database, o: Opportunity) {
  const [customer] = o.customerId ? await db.select({ name: customers.name }).from(customers).where(eq(customers.id, o.customerId)) : [];
  const [quotation] = o.quotationId ? await db.select({ number: salesQuotations.number }).from(salesQuotations).where(eq(salesQuotations.id, o.quotationId)) : [];
  const [lead] = o.leadId ? await db.select({ number: crmLeads.number }).from(crmLeads).where(eq(crmLeads.id, o.leadId)) : [];
  return {
    id: o.id,
    number: o.number,
    title: o.title,
    customerId: o.customerId,
    customerName: customer?.name ?? null,
    prospectName: o.prospectName,
    leadId: o.leadId,
    leadNumber: lead?.number ?? null,
    currency: o.currency.trim(),
    amount: o.amount,
    probability: o.probability,
    stage: o.stage,
    expectedCloseDate: o.expectedCloseDate,
    quotationId: o.quotationId,
    quotationNumber: quotation?.number ?? null,
    lostReason: o.lostReason,
    closedOn: o.closedOn,
    createdByLabel: o.createdByLabel
  };
}

/** A customer of this company and, when given, a quotation for that customer (the database checks the same). */
async function checkParties(db: Database, companyId: string, customerId: string | null | undefined, quotationId: string | null | undefined) {
  const errors: string[] = [];
  if (customerId) {
    const [c] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
    if (!c) errors.push('The customer does not exist in this company');
  }
  if (quotationId) {
    const [q] = await db.select({ customerId: salesQuotations.customerId, number: salesQuotations.number }).from(salesQuotations).where(and(eq(salesQuotations.id, quotationId), eq(salesQuotations.companyId, companyId)));
    if (!q) errors.push('The quotation does not exist in this company');
    else if (q.customerId !== customerId) errors.push(`${q.number} is for another customer`);
  }
  if (errors.length) throw o2cRefused(errors);
}

async function insertOpportunity(tx: Database, session: Session, companyId: string, input: OpportunityInput & { leadId?: string }) {
  const stage = input.stage ?? 'PROSPECTING';
  if (stage === 'WON' || stage === 'LOST') throw o2cRefused(['An opportunity starts open; win or lose it afterwards']);
  const probability = input.probability ?? 10;
  const errors = probabilityErrors(probability);
  if (!input.customerId && !input.prospectName?.trim()) errors.push('Name the customer or the prospect');
  if (errors.length) throw o2cRefused(errors);
  await checkParties(tx, companyId, input.customerId, input.quotationId);
  const base = await baseCurrencyOf(tx, companyId);
  const number = await allocateNumber(tx, companyId, 'OPP', yearOf(today()));
  const [o] = await tx
    .insert(crmOpportunities)
    .values({
      tenantId: session.tenantId,
      companyId,
      number,
      title: input.title,
      customerId: input.customerId ?? null,
      prospectName: input.customerId ? '' : (input.prospectName ?? '').trim(),
      leadId: input.leadId ?? null,
      currency: base.code,
      amount: input.amount ?? '0',
      probability,
      stage,
      expectedCloseDate: input.expectedCloseDate ?? null,
      quotationId: input.quotationId ?? null,
      createdBy: session.user.id,
      createdByLabel: session.actorLabel
    })
    .returning();
  const dto = await opportunityDto(tx, o!);
  await o2cAudit(tx, session, companyId, 'crm_opportunity', o!.id, 'CREATE', null, dto);
  return dto;
}

export async function getOpportunity(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(crmOpportunities).where(and(eq(crmOpportunities.id, id), eq(crmOpportunities.companyId, companyId)));
  const [o] = lock ? await query.for('update') : await query;
  if (!o) throw notFound('Opportunity');
  return o;
}

export const getOpportunityDto = async (db: Database, companyId: string, id: string) => opportunityDto(db, await getOpportunity(db, companyId, id));

export async function listOpportunities(db: Database, companyId: string, query: { stage?: OpportunityStage | undefined; customerId?: string | undefined }) {
  const where: SQL[] = [eq(crmOpportunities.companyId, companyId)];
  if (query.stage) where.push(eq(crmOpportunities.stage, query.stage));
  if (query.customerId) where.push(eq(crmOpportunities.customerId, query.customerId));
  const rows = await db.select().from(crmOpportunities).where(and(...where)).orderBy(desc(crmOpportunities.createdAt));
  return Promise.all(rows.map(o => opportunityDto(db, o)));
}

export const createOpportunity = (db: Database, session: Session, companyId: string, input: OpportunityInput) => db.transaction(tx => insertOpportunity(tx, session, companyId, input));

async function changeOpportunity(db: Database, session: Session, companyId: string, id: string, action: string, change: (o: Opportunity) => Partial<Opportunity>) {
  return db.transaction(async tx => {
    const before = await getOpportunity(tx, companyId, id, true);
    mayChange(session, before, before.number);
    const set = change(before);
    const next = { ...before, ...set };
    const errors = opportunityMoveErrors(before.stage, next.stage, !!next.customerId);
    errors.push(...probabilityErrors(next.probability));
    if (!next.customerId && !next.prospectName.trim()) errors.push('Name the customer or the prospect');
    if (errors.length) throw o2cRefused(errors);
    await checkParties(tx, companyId, next.customerId, next.quotationId);
    const beforeDto = await opportunityDto(tx, before);
    const [after] = await tx.update(crmOpportunities).set(set).where(eq(crmOpportunities.id, id)).returning();
    const dto = await opportunityDto(tx, after!);
    await o2cAudit(tx, session, companyId, 'crm_opportunity', id, action, beforeDto, dto);
    return dto;
  });
}

export const updateOpportunity = (db: Database, session: Session, companyId: string, id: string, input: Partial<OpportunityInput>) => {
  if (input.stage === 'WON' || input.stage === 'LOST') throw o2cRefused(['Use win or lose to close an opportunity']);
  return changeOpportunity(db, session, companyId, id, 'UPDATE', () => ({
    ...(input.title !== undefined && { title: input.title }),
    ...(input.customerId !== undefined && { customerId: input.customerId }),
    ...(input.prospectName !== undefined && { prospectName: input.prospectName }),
    ...(input.amount !== undefined && { amount: input.amount }),
    ...(input.probability !== undefined && { probability: input.probability }),
    ...(input.stage !== undefined && { stage: input.stage }),
    ...(input.expectedCloseDate !== undefined && { expectedCloseDate: input.expectedCloseDate }),
    ...(input.quotationId !== undefined && { quotationId: input.quotationId })
  }));
};

export const winOpportunity = (db: Database, session: Session, companyId: string, id: string, input: { customerId?: string | undefined; quotationId?: string | undefined }) =>
  changeOpportunity(db, session, companyId, id, 'WIN', () => ({
    stage: 'WON',
    probability: 100,
    closedOn: today(),
    ...(input.customerId && { customerId: input.customerId, prospectName: '' }),
    ...(input.quotationId && { quotationId: input.quotationId })
  }));

export const loseOpportunity = (db: Database, session: Session, companyId: string, id: string, reason: string) =>
  changeOpportunity(db, session, companyId, id, 'LOSE', () => ({ stage: 'LOST', probability: 0, lostReason: reason, closedOn: today() }));

/** The pipeline by stage with weighted amounts (amount × probability), computed on request. */
export async function pipeline(db: Database, companyId: string) {
  const base = await baseCurrencyOf(db, companyId);
  const rows = await db.select({ stage: crmOpportunities.stage, amount: crmOpportunities.amount, probability: crmOpportunities.probability }).from(crmOpportunities).where(eq(crmOpportunities.companyId, companyId));
  return { currency: base.code, stages: pipelineByStage(rows, base.scale) };
}

// ---------- activities ----------

async function activityDto(db: Database, a: Activity) {
  const [lead] = a.leadId ? await db.select({ number: crmLeads.number }).from(crmLeads).where(eq(crmLeads.id, a.leadId)) : [];
  const [opp] = a.opportunityId ? await db.select({ number: crmOpportunities.number }).from(crmOpportunities).where(eq(crmOpportunities.id, a.opportunityId)) : [];
  const [customer] = a.customerId ? await db.select({ name: customers.name }).from(customers).where(eq(customers.id, a.customerId)) : [];
  return {
    id: a.id,
    activityType: a.activityType,
    subject: a.subject,
    dueDate: a.dueDate,
    leadId: a.leadId,
    leadNumber: lead?.number ?? null,
    opportunityId: a.opportunityId,
    opportunityNumber: opp?.number ?? null,
    customerId: a.customerId,
    customerName: customer?.name ?? null,
    completedOn: a.completedOn,
    outcome: a.outcome,
    overdue: !a.completedOn && a.dueDate < today(),
    createdByLabel: a.createdByLabel
  };
}

export async function listActivities(db: Database, companyId: string, query: { open?: boolean | undefined; leadId?: string | undefined; opportunityId?: string | undefined; customerId?: string | undefined }) {
  const where: SQL[] = [eq(crmActivities.companyId, companyId)];
  if (query.open) where.push(isNull(crmActivities.completedOn));
  if (query.leadId) where.push(eq(crmActivities.leadId, query.leadId));
  if (query.opportunityId) where.push(eq(crmActivities.opportunityId, query.opportunityId));
  if (query.customerId) where.push(eq(crmActivities.customerId, query.customerId));
  const rows = await db.select().from(crmActivities).where(and(...where)).orderBy(asc(crmActivities.dueDate), asc(crmActivities.createdAt));
  return Promise.all(rows.map(a => activityDto(db, a)));
}

export async function createActivity(db: Database, session: Session, companyId: string, input: ActivityInput) {
  if (!input.leadId && !input.opportunityId && !input.customerId) throw o2cRefused(['An activity is about a lead, an opportunity or a customer']);
  return db.transaction(async tx => {
    if (input.leadId) await getLead(tx, companyId, input.leadId);
    if (input.opportunityId) await getOpportunity(tx, companyId, input.opportunityId);
    await checkParties(tx, companyId, input.customerId, undefined);
    const [a] = await tx
      .insert(crmActivities)
      .values({
        tenantId: session.tenantId,
        companyId,
        activityType: input.activityType,
        subject: input.subject,
        dueDate: input.dueDate,
        leadId: input.leadId ?? null,
        opportunityId: input.opportunityId ?? null,
        customerId: input.customerId ?? null,
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    const dto = await activityDto(tx, a!);
    await o2cAudit(tx, session, companyId, 'crm_activity', a!.id, 'CREATE', null, dto);
    return dto;
  });
}

export async function completeActivity(db: Database, session: Session, companyId: string, id: string, outcome: string) {
  return db.transaction(async tx => {
    const [before] = await tx.select().from(crmActivities).where(and(eq(crmActivities.id, id), eq(crmActivities.companyId, companyId))).for('update');
    if (!before) throw notFound('Activity');
    mayChange(session, before, 'this activity');
    if (before.completedOn) throw o2cRefused(['The activity is already completed; it is kept as it was']);
    const beforeDto = await activityDto(tx, before);
    const [after] = await tx.update(crmActivities).set({ completedOn: today(), outcome }).where(eq(crmActivities.id, id)).returning();
    const dto = await activityDto(tx, after!);
    await o2cAudit(tx, session, companyId, 'crm_activity', id, 'COMPLETE', beforeDto, dto);
    return dto;
  });
}
