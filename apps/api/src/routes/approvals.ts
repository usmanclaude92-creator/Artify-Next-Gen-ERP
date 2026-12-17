import { and, desc, eq, lt, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { decideApproval } from '@artify/domain';
import { writeAudit } from '../db/audit.ts';
import type { Database } from '../db/connect.ts';
import { approvalRequests, approvalStatus, companies, currencies, journalEntries } from '../db/schema.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import { decodeCursor, pageInfo, toPage } from '../pagination.ts';
import { defineRoute } from '../route.ts';
import { requirePermission, type Session } from '../session.ts';

// Plan T-14: server-side approval of documents. One level: the rules are `decideApproval` (same company, APPROVE permission,
// never your own request, within your approval limit), decided from database state on every call. Chains, delegation and
// escalation are not built: the owner has not defined them (D-01).

const decimal = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a decimal amount with at most 3 decimals, for example 142500.000');

const createBody = z.object({
  documentType: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/, 'Use lower-case letters, numbers and underscores'),
  documentId: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  amount: decimal,
  currency: z.string().length(3).transform(v => v.toUpperCase())
});

const dto = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  documentType: z.string(),
  documentId: z.string(),
  description: z.string(),
  amount: z.string(),
  currency: z.string(),
  status: z.enum(approvalStatus.enumValues),
  requestedBy: z.uuid(),
  requestedAt: z.iso.datetime(),
  decidedBy: z.uuid().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  decisionNote: z.string().nullable()
});

const toDto = (r: typeof approvalRequests.$inferSelect): z.infer<typeof dto> => ({
  id: r.id,
  companyId: r.companyId,
  documentType: r.documentType,
  documentId: r.documentId,
  description: r.description,
  amount: r.amount,
  currency: r.currency,
  status: r.status,
  requestedBy: r.requestedBy,
  requestedAt: r.requestedAt.toISOString(),
  decidedBy: r.decidedBy,
  decidedAt: r.decidedAt?.toISOString() ?? null,
  decisionNote: r.decisionNote
});

const listQuery = z.object({
  status: z.enum(approvalStatus.enumValues).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional()
});

const idParams = z.object({ id: z.uuid() });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Purchase orders, invoice overrides and sales-order credit releases are approved through their own routes, which check the
// document itself (plan T-17a, D-44; T-18a, D-91).
const RESERVED_TYPES = ['purchase_order', 'purchase_requisition', 'supplier_invoice_override', 'sales_order_credit_release', 'sales_quotation', 'supplier_payment', 'bank_transfer', 'bank_guarantee', 'letter_of_credit'];
const notReserved = (documentType: string) => {
  if (RESERVED_TYPES.includes(documentType)) throw conflict('use_document_route', `Approvals of type ${documentType} are requested and decided on the document itself`);
};
const isUniqueViolation = (error: unknown) => (error as { cause?: { code?: string } })?.cause?.code === '23505';

const activeCompany = (session: Session): string => {
  if (!session.principal || !session.companyId) throw forbidden('company_required', 'Choose a company you belong to (X-Company-Id) for this action');
  return session.companyId;
};

const snapshot = (r: typeof approvalRequests.$inferSelect) => ({ documentType: r.documentType, documentId: r.documentId, amount: r.amount, currency: r.currency, status: r.status, decisionNote: r.decisionNote });

/** Moves an open request to its final state in one guarded statement, so two simultaneous decisions cannot both win. */
async function finish(db: Database, session: Session, before: typeof approvalRequests.$inferSelect, status: 'APPROVED' | 'REJECTED' | 'CANCELLED', note: string | undefined, action: string) {
  return db.transaction(async tx => {
    const [after] = await tx
      .update(approvalRequests)
      .set({ status, decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null })
      .where(and(eq(approvalRequests.id, before.id), eq(approvalRequests.status, 'PENDING')))
      .returning();
    if (!after) throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
    await writeAudit(tx, {
      tenantId: session.tenantId,
      companyId: after.companyId,
      actorUserId: session.user.id,
      actorLabel: session.actorLabel,
      entity: 'approval_request',
      entityId: after.id,
      action,
      before: snapshot(before),
      after: snapshot(after),
      requestId: session.requestId
    });
    return toDto(after);
  });
}

async function load(db: Database, session: Session, id: string) {
  const companyId = activeCompany(session);
  const [row] = await db.select().from(approvalRequests).where(and(eq(approvalRequests.id, id), eq(approvalRequests.companyId, companyId)));
  if (!row) throw notFound('Approval request');
  notReserved(row.documentType);
  return row;
}

export const approvalRoutes = (db: Database) => [
  defineRoute({
    method: 'post',
    url: '/v1/approvals',
    tag: 'Approvals',
    summary: 'Ask for approval of a document in the active company',
    auth: 'user',
    idempotent: true,
    body: createBody,
    success: { status: 201, schema: dto },
    handler: async ({ session, body, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'CREATE');
      notReserved(body.documentType);
      const [currency] = await db.select().from(currencies).where(eq(currencies.code, body.currency));
      if (!currency) throw new AppError(422, 'unknown_currency', `Currency ${body.currency} is not supported`);
      try {
        return await db.transaction(async tx => {
          const [created] = await tx.insert(approvalRequests).values({ ...body, tenantId: session.tenantId, companyId, requestedBy: session.user.id }).returning();
          await writeAudit(tx, {
            tenantId: session.tenantId,
            companyId,
            actorUserId: session.user.id,
            actorLabel: session.actorLabel,
            entity: 'approval_request',
            entityId: created!.id,
            action: 'CREATE',
            after: snapshot(created!),
            requestId: session.requestId
          });
          return toDto(created!);
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict('approval_already_pending', 'This document already has an open approval request');
        throw error;
      }
    }
  }),

  defineRoute({
    method: 'get',
    url: '/v1/approvals',
    tag: 'Approvals',
    summary: 'List approval requests in the active company, newest first',
    auth: 'user',
    query: listQuery,
    success: { status: 200, schema: z.object({ data: z.array(dto), page: pageInfo }) },
    handler: async ({ session, query, db }) => {
      const companyId = activeCompany(session);
      requirePermission(session, 'VIEW');
      const after = decodeCursor(query.cursor, raw => z.object({ at: z.string(), id: z.uuid() }).parse(raw));
      const filters: (SQL | undefined)[] = [eq(approvalRequests.companyId, companyId), query.status ? eq(approvalRequests.status, query.status) : undefined, after ? lt(approvalRequests.requestedAt, new Date(after.at)) : undefined];
      const rows = await db
        .select()
        .from(approvalRequests)
        .where(and(...filters))
        .orderBy(desc(approvalRequests.requestedAt), desc(approvalRequests.id))
        .limit(query.limit + 1);
      const page = toPage(rows, query.limit, last => ({ at: last.requestedAt.toISOString(), id: last.id }));
      return { data: page.data.map(toDto), page: page.page };
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/approvals/:id/approve',
    tag: 'Approvals',
    summary: 'Approve a request (segregation of duties and your approval limit are enforced)',
    auth: 'user',
    params: idParams,
    body: z.object({ note: z.string().trim().max(500).optional() }),
    success: { status: 200, schema: dto },
    handler: async ({ session, params, body, db }) => {
      const row = await load(db, session, params.id);
      // Approval limits are plain amounts in the company's base currency. A request in another currency cannot be compared
      // without a conversion rate, which does not exist yet, so it is refused (fail closed) instead of compared as if equal.
      // PROPOSED rule, owner decision D-26.
      const [company] = await db.select({ baseCurrency: companies.baseCurrency }).from(companies).where(eq(companies.id, row.companyId));
      if (!company || company.baseCurrency !== row.currency) {
        throw new AppError(422, 'approval_currency_unsupported', `Approval limits are in the company base currency (${company?.baseCurrency ?? 'unknown'}); a request in ${row.currency} cannot be approved until currency conversion is defined`);
      }
      const decision = decideApproval(session.principal!, { id: row.id, companyId: row.companyId, type: row.documentType, amount: row.amount, createdBy: row.requestedBy });
      if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), decision.message);
      // Maker-checker on the document itself: whoever created a journal cannot approve it, even when a colleague submitted it.
      if (row.documentType === 'journal_entry' && UUID.test(row.documentId)) {
        const [journal] = await db.select({ createdBy: journalEntries.createdBy }).from(journalEntries).where(and(eq(journalEntries.id, row.documentId), eq(journalEntries.companyId, row.companyId)));
        if (journal?.createdBy === session.user.id) throw forbidden('self_approval', 'You cannot approve a journal you created (segregation of duties).');
      }
      return finish(db, session, row, 'APPROVED', body.note, 'APPROVE');
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/approvals/:id/reject',
    tag: 'Approvals',
    summary: 'Reject a request; a reason is required',
    auth: 'user',
    params: idParams,
    body: z.object({ note: z.string().trim().min(3).max(500) }),
    success: { status: 200, schema: dto },
    handler: async ({ session, params, body, db }) => {
      const row = await load(db, session, params.id);
      requirePermission(session, 'REJECT');
      if (row.requestedBy === session.user.id) throw forbidden('self_rejection', 'You cannot reject your own request; cancel it instead');
      return finish(db, session, row, 'REJECTED', body.note, 'REJECT');
    }
  }),

  defineRoute({
    method: 'post',
    url: '/v1/approvals/:id/cancel',
    tag: 'Approvals',
    summary: 'Withdraw your own open request',
    auth: 'user',
    params: idParams,
    body: z.object({ note: z.string().trim().max(500).optional() }),
    success: { status: 200, schema: dto },
    handler: async ({ session, params, body, db }) => {
      const row = await load(db, session, params.id);
      if (row.requestedBy !== session.user.id) throw forbidden('not_requester', 'Only the person who made the request can withdraw it');
      return finish(db, session, row, 'CANCELLED', body.note, 'CANCEL');
    }
  })
];
