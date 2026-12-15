import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { compareDecimal, decideApproval, lineAmounts, sumDecimal } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { approvalRequests, financeDimensions, glAccounts, numberSeries, purchaseOrders, purchaseRequisitionLines, purchaseRequisitions } from '../db/schema.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, p2pAudit, p2pRefused, today, yearOf } from './common.ts';
import { createPurchaseOrder } from './purchasing.ts';

// Purchase requisitions (plan T-17c, defaults D-56 to D-59): a draft is submitted for one approval by someone other than the
// requester, within their single approval limit for the estimated total (D-56); an approved requisition is converted whole into
// one draft purchase order for one supplier (D-58), which then needs its own approval (D-44, D-57).

export const PR_APPROVAL_TYPE = 'purchase_requisition';

type Requisition = typeof purchaseRequisitions.$inferSelect;
type RequisitionLine = typeof purchaseRequisitionLines.$inferSelect;

export interface PrLineInput {
  description: string;
  quantity: string;
  uom: string;
  estimatedUnitPrice: string;
  accountCode: string;
  costCenter?: string | undefined;
}

export interface PrInput {
  title: string;
  neededBy?: string | undefined;
  notes?: string | undefined;
  lines: PrLineInput[];
}

export interface PrConvertInput {
  supplierId: string;
  orderDate?: string | undefined;
  notes?: string | undefined;
  /** One entry for every requisition line (whole conversion, D-58). */
  lines: { lineId: string; taxCode: string; unitPrice?: string | undefined }[];
}

export async function getRequisition(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(purchaseRequisitions).where(and(eq(purchaseRequisitions.id, id), eq(purchaseRequisitions.companyId, companyId)));
  const [pr] = lock ? await query.for('update') : await query;
  if (!pr) throw notFound('Purchase requisition');
  return pr;
}

async function prLines(db: Database, id: string) {
  return db.select().from(purchaseRequisitionLines).where(eq(purchaseRequisitionLines.requisitionId, id)).orderBy(asc(purchaseRequisitionLines.lineNo));
}

export async function prDto(db: Database, pr: Requisition, lines?: RequisitionLine[]) {
  const ls = lines ?? (await prLines(db, pr.id));
  const accountIds = [...new Set(ls.map(l => l.accountId))];
  const dimIds = [...new Set(ls.map(l => l.costCenterId).filter((x): x is string => !!x))];
  const accounts = accountIds.length ? await db.select({ id: glAccounts.id, code: glAccounts.code, name: glAccounts.name }).from(glAccounts).where(inArray(glAccounts.id, accountIds)) : [];
  const dims = dimIds.length ? await db.select({ id: financeDimensions.id, code: financeDimensions.code }).from(financeDimensions).where(inArray(financeDimensions.id, dimIds)) : [];
  const [po] = pr.poId ? await db.select({ number: purchaseOrders.number, status: purchaseOrders.status }).from(purchaseOrders).where(eq(purchaseOrders.id, pr.poId)) : [];
  return {
    id: pr.id,
    number: pr.number,
    title: pr.title,
    neededBy: pr.neededBy,
    notes: pr.notes,
    status: pr.status,
    currency: pr.currency.trim(),
    estimatedTotal: pr.estimatedTotal,
    approvalRequestId: pr.approvalRequestId,
    approvedByLabel: pr.approvedByLabel,
    poId: pr.poId,
    poNumber: po?.number ?? null,
    poStatus: po?.status ?? null,
    createdByLabel: pr.createdByLabel,
    createdAt: pr.createdAt.toISOString(),
    lines: ls.map(l => ({
      id: l.id,
      lineNo: l.lineNo,
      description: l.description,
      quantity: l.quantity,
      uom: l.uom,
      estimatedUnitPrice: l.estimatedUnitPrice,
      estimatedAmount: l.estimatedAmount,
      accountCode: accounts.find(a => a.id === l.accountId)?.code ?? '',
      accountName: accounts.find(a => a.id === l.accountId)?.name ?? '',
      costCenter: l.costCenterId ? (dims.find(d => d.id === l.costCenterId)?.code ?? null) : null
    }))
  };
}

/** The same account and cost-centre rules as purchase order lines (D-41), with the estimate priced without VAT. */
async function estimateLines(db: Database, companyId: string, lines: PrLineInput[], scale: number) {
  const errors: string[] = [];
  const accounts = await db.select().from(glAccounts).where(eq(glAccounts.companyId, companyId));
  const dims = await db.select().from(financeDimensions).where(eq(financeDimensions.companyId, companyId));
  const priced = lines.map((l, i) => {
    const where = `Line ${i + 1}`;
    const account = accounts.find(a => a.code === l.accountCode);
    if (!account) errors.push(`${where}: account ${l.accountCode} does not exist`);
    else if (!account.isActive) errors.push(`${where}: account ${l.accountCode} is inactive`);
    else if (accounts.some(c => c.parentId === account.id)) errors.push(`${where}: account ${l.accountCode} is a header account; choose a posting account`);
    else if (account.controlKind) errors.push(`${where}: account ${l.accountCode} is a control account`);
    else if (account.accountClass !== 'EXPENSE' && account.accountClass !== 'ASSET') errors.push(`${where}: account ${l.accountCode} is not an expense or asset account`);
    let costCenterId: string | null = null;
    if (l.costCenter) {
      const d = dims.find(x => x.code === l.costCenter && x.kind === 'COST_CENTER' && x.isActive);
      if (!d) errors.push(`${where}: cost centre ${l.costCenter} does not exist or is inactive`);
      costCenterId = d?.id ?? null;
    }
    const { net } = lineAmounts({ quantity: l.quantity, unitPrice: l.estimatedUnitPrice, vatRate: '0' }, scale);
    return { lineNo: i + 1, description: l.description, quantity: l.quantity, uom: l.uom, estimatedUnitPrice: l.estimatedUnitPrice, estimatedAmount: net, accountId: account?.id ?? '', costCenterId };
  });
  if (errors.length) throw p2pRefused(errors);
  return { lines: priced, total: sumDecimal(priced.map(l => l.estimatedAmount), scale) };
}

async function requireSeries(db: Database, companyId: string) {
  const [series] = await db.select({ id: numberSeries.id }).from(numberSeries).where(and(eq(numberSeries.companyId, companyId), eq(numberSeries.documentType, 'PR')));
  if (!series) throw p2pRefused(['Purchase requisitions are not set up for this company (no PR number series)']);
}

export async function createRequisition(db: Database, session: Session, companyId: string, input: PrInput) {
  const base = await baseCurrencyOf(db, companyId);
  await requireSeries(db, companyId);
  const priced = await estimateLines(db, companyId, input.lines, base.scale);
  return db.transaction(async tx => {
    const number = await allocateNumber(tx, companyId, 'PR', yearOf(today()));
    const [pr] = await tx
      .insert(purchaseRequisitions)
      .values({
        tenantId: session.tenantId,
        companyId,
        number,
        title: input.title,
        neededBy: input.neededBy ?? null,
        notes: input.notes ?? '',
        currency: base.code,
        estimatedTotal: priced.total,
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    await tx.insert(purchaseRequisitionLines).values(priced.lines.map(l => ({ ...l, requisitionId: pr!.id, companyId })));
    const dto = await prDto(tx, pr!);
    await p2pAudit(tx, session, companyId, 'purchase_requisition', pr!.id, 'CREATE', null, dto);
    return dto;
  });
}

/** Only the requester changes their own draft. */
export async function updateRequisition(db: Database, session: Session, companyId: string, id: string, input: PrInput) {
  const base = await baseCurrencyOf(db, companyId);
  const priced = await estimateLines(db, companyId, input.lines, base.scale);
  return db.transaction(async tx => {
    const before = await getRequisition(tx, companyId, id, true);
    if (before.status !== 'DRAFT') throw p2pRefused([`${before.number} is ${before.status.toLowerCase()}; only a draft can be edited`]);
    if (before.createdBy !== session.user.id) throw forbidden('not_requester', `Only ${before.createdByLabel}, who raised ${before.number}, can change it`);
    const beforeDto = await prDto(tx, before);
    await tx.delete(purchaseRequisitionLines).where(eq(purchaseRequisitionLines.requisitionId, id));
    const [pr] = await tx
      .update(purchaseRequisitions)
      .set({ title: input.title, neededBy: input.neededBy ?? null, notes: input.notes ?? '', estimatedTotal: priced.total })
      .where(eq(purchaseRequisitions.id, id))
      .returning();
    await tx.insert(purchaseRequisitionLines).values(priced.lines.map(l => ({ ...l, requisitionId: id, companyId })));
    const dto = await prDto(tx, pr!);
    await p2pAudit(tx, session, companyId, 'purchase_requisition', id, 'UPDATE', beforeDto, dto);
    return dto;
  });
}

/** Every requisition needs one approval (D-56). */
export async function submitRequisition(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const pr = await getRequisition(tx, companyId, id, true);
    if (pr.status !== 'DRAFT') throw p2pRefused([`${pr.number} is ${pr.status.toLowerCase()}; only a draft can be submitted`]);
    if (pr.createdBy !== session.user.id) throw forbidden('not_requester', `Only ${pr.createdByLabel}, who raised ${pr.number}, can submit it`);
    if (compareDecimal(pr.estimatedTotal, '0') <= 0) throw p2pRefused([`${pr.number} has no estimated value to approve`]);
    const [request] = await tx
      .insert(approvalRequests)
      .values({ tenantId: session.tenantId, companyId, documentType: PR_APPROVAL_TYPE, documentId: pr.id, description: `Purchase requisition ${pr.number}: ${pr.title}`, amount: pr.estimatedTotal, currency: pr.currency, requestedBy: session.user.id })
      .returning();
    const [after] = await tx.update(purchaseRequisitions).set({ status: 'SUBMITTED', approvalRequestId: request!.id }).where(eq(purchaseRequisitions.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'purchase_requisition', id, 'SUBMIT', { status: pr.status }, { status: after!.status, approvalRequestId: request!.id, amount: pr.estimatedTotal });
    return prDto(tx, after!);
  });
}

/** One approval by someone other than the requester, with APPROVE and within their limit (D-56, D-26). Rejection returns it to draft. */
export async function decideRequisition(db: Database, session: Session, companyId: string, id: string, approve: boolean, note: string | undefined) {
  return db.transaction(async tx => {
    const pr = await getRequisition(tx, companyId, id, true);
    if (pr.status !== 'SUBMITTED' || !pr.approvalRequestId) throw p2pRefused([`${pr.number} is ${pr.status.toLowerCase()}; it is not waiting for approval`]);
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, pr.approvalRequestId)).for('update');
    if (!request || request.status !== 'PENDING') throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
    const base = await baseCurrencyOf(tx, companyId);
    if (request.currency.trim() !== base.code) throw new AppError(422, 'approval_currency_unsupported', `Approval limits are in ${base.code}; this requisition is in ${request.currency}`);
    if (compareDecimal(request.amount, pr.estimatedTotal) !== 0) throw p2pRefused([`The approval request of ${pr.number} is for ${request.amount}, but the requisition is for ${pr.estimatedTotal}`]);
    const decision = decideApproval(session.principal!, { id: request.id, companyId, type: PR_APPROVAL_TYPE, amount: pr.estimatedTotal, createdBy: pr.createdBy });
    if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), decision.message);
    await tx
      .update(approvalRequests)
      .set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null })
      .where(eq(approvalRequests.id, request.id));
    const [after] = await tx
      .update(purchaseRequisitions)
      .set(approve ? { status: 'APPROVED', approvedBy: session.user.id, approvedByLabel: session.actorLabel } : { status: 'DRAFT', approvalRequestId: null })
      .where(eq(purchaseRequisitions.id, id))
      .returning();
    await p2pAudit(tx, session, companyId, 'approval_request', request.id, approve ? 'APPROVE' : 'REJECT', { status: 'PENDING' }, { status: approve ? 'APPROVED' : 'REJECTED', decisionNote: note ?? null });
    await p2pAudit(tx, session, companyId, 'purchase_requisition', id, approve ? 'APPROVE' : 'REJECT', { status: pr.status }, { status: after!.status, note: note ?? null });
    return prDto(tx, after!);
  });
}

/** The requester cancels their own requisition; a buyer may cancel any one not yet converted. An open request is cancelled with it. */
export async function cancelRequisition(db: Database, session: Session, companyId: string, id: string, reason: string, mayCancelOthers: boolean) {
  return db.transaction(async tx => {
    const pr = await getRequisition(tx, companyId, id, true);
    if (pr.status === 'CANCELLED' || pr.status === 'CONVERTED') throw p2pRefused([`${pr.number} is already ${pr.status.toLowerCase()}`]);
    if (pr.createdBy !== session.user.id && !mayCancelOthers) throw forbidden('not_requester', `Only ${pr.createdByLabel}, who raised ${pr.number}, or a buyer can cancel it`);
    if (pr.approvalRequestId) {
      await tx
        .update(approvalRequests)
        .set({ status: 'CANCELLED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: reason })
        .where(and(eq(approvalRequests.id, pr.approvalRequestId), eq(approvalRequests.status, 'PENDING')));
    }
    const [after] = await tx.update(purchaseRequisitions).set({ status: 'CANCELLED' }).where(eq(purchaseRequisitions.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'purchase_requisition', id, 'CANCEL', { status: pr.status }, { status: after!.status, reason });
    return prDto(tx, after!);
  });
}

/**
 * Converts an approved requisition, whole, into one draft purchase order for one supplier (D-58). The order is priced and checked
 * like any other (tax codes on the order date, D-47) and still needs its own approval before it is issued (D-44, D-57).
 */
export async function convertRequisition(db: Database, session: Session, companyId: string, id: string, input: PrConvertInput) {
  return db.transaction(async tx => {
    const pr = await getRequisition(tx, companyId, id, true);
    if (pr.status !== 'APPROVED' || !pr.approvalRequestId) throw p2pRefused([`${pr.number} is ${pr.status.toLowerCase()}; only an approved requisition can be converted`]);
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, pr.approvalRequestId));
    if (!request || request.status !== 'APPROVED' || request.documentType !== PR_APPROVAL_TYPE || request.documentId !== pr.id || compareDecimal(request.amount, pr.estimatedTotal) !== 0 || request.decidedBy === pr.createdBy) {
      throw p2pRefused([`${pr.number} has no valid approval for ${pr.estimatedTotal}`]);
    }
    const lines = await prLines(tx, id);
    const errors: string[] = [];
    const byId = new Map(input.lines.map(l => [l.lineId, l]));
    if (byId.size !== input.lines.length) errors.push('Each requisition line can be given only once');
    for (const l of input.lines) if (!lines.some(x => x.id === l.lineId)) errors.push(`Line ${l.lineId} is not a line of ${pr.number}`);
    for (const l of lines) if (!byId.has(l.id)) errors.push(`Line ${l.lineNo} is missing; a requisition is converted whole (default D-58)`);
    if (errors.length) throw p2pRefused(errors);
    const accounts = await tx.select({ id: glAccounts.id, code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.companyId, companyId));
    const dims = await tx.select({ id: financeDimensions.id, code: financeDimensions.code }).from(financeDimensions).where(eq(financeDimensions.companyId, companyId));
    const orderLines = lines.map(l => {
      const given = byId.get(l.id)!;
      return {
        description: l.description,
        quantity: l.quantity,
        uom: l.uom,
        unitPrice: given.unitPrice ?? l.estimatedUnitPrice,
        taxCode: given.taxCode,
        accountCode: accounts.find(a => a.id === l.accountId)?.code ?? '',
        costCenter: l.costCenterId ? dims.find(d => d.id === l.costCenterId)?.code : undefined,
        requisitionLineId: l.id
      };
    });
    const notes = input.notes ?? `From purchase requisition ${pr.number}: ${pr.title}`;
    let poId = '';
    const po = await createPurchaseOrder(tx, session, companyId, { supplierId: input.supplierId, orderDate: input.orderDate ?? today(), notes, lines: orderLines }, async (inner, created) => {
      poId = created.id;
      await inner.update(purchaseRequisitions).set({ status: 'CONVERTED', poId: created.id }).where(eq(purchaseRequisitions.id, id));
    });
    const [after] = await tx.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.id, id));
    await p2pAudit(tx, session, companyId, 'purchase_requisition', id, 'CONVERT', { status: pr.status }, { status: after!.status, poId, poNumber: po.number });
    return { requisition: await prDto(tx, after!, lines), purchaseOrder: po };
  });
}

export async function listRequisitions(db: Database, companyId: string, status?: Requisition['status']) {
  const rows = await db
    .select()
    .from(purchaseRequisitions)
    .where(and(eq(purchaseRequisitions.companyId, companyId), status ? eq(purchaseRequisitions.status, status) : undefined))
    .orderBy(desc(purchaseRequisitions.createdAt))
    .limit(200);
  return Promise.all(rows.map(pr => prDto(db, pr)));
}
