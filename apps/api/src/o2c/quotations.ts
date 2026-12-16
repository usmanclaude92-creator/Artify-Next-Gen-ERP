import { and, asc, desc, eq } from 'drizzle-orm';
import { QUOTATION_DEFAULT_VALIDITY_DAYS, compareDecimal, decideApproval, maxDiscountPercent, quotationExpired, quotationValidityErrors } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { approvalRequests, customers, salesQuotationLines, salesQuotations } from '../db/schema.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, documentCurrency, toBase, lineReferences, o2cAudit, o2cRefused, today, yearOf } from './common.ts';
import { activeCustomer, createOrder, priceLines, type OrderLineInput } from './orders.ts';

// Sales quotations (plan T-18e, defaults D-111 to D-115): priced like orders (free-text lines, line discount, tax code, rounding per
// line), valid for at most 90 days, approved once by someone other than the creator with APPROVE and a limit covering the gross,
// then converted whole into one draft sales order no later than the last valid day. The order then goes through its own credit
// check when it is submitted. A quotation is edited only as a draft; after approval it is cancelled and quoted again (D-114).

export const QUOTATION_APPROVAL_TYPE = 'sales_quotation';

type Quotation = typeof salesQuotations.$inferSelect;
type QuotationLine = typeof salesQuotationLines.$inferSelect;

export interface QuotationInput {
  customerId: string;
  quoteDate: string;
  validUntil?: string | undefined;
  customerReference?: string | undefined;
  notes?: string | undefined;
  lines: OrderLineInput[];
}

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export async function getQuotation(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(salesQuotations).where(and(eq(salesQuotations.id, id), eq(salesQuotations.companyId, companyId)));
  const [q] = lock ? await query.for('update') : await query;
  if (!q) throw notFound('Sales quotation');
  return q;
}

async function quotationLines(db: Database, quotationId: string) {
  return db.select().from(salesQuotationLines).where(eq(salesQuotationLines.quotationId, quotationId)).orderBy(asc(salesQuotationLines.lineNo));
}

export async function quotationDto(db: Database, q: Quotation, lines?: QuotationLine[]) {
  const ls = lines ?? (await quotationLines(db, q.id));
  const [customer] = await db.select().from(customers).where(eq(customers.id, q.customerId));
  const refs = await lineReferences(db, q.companyId);
  return {
    id: q.id,
    number: q.number,
    customerId: q.customerId,
    customerName: customer?.name ?? '',
    currency: q.currency.trim(),
    quoteDate: q.quoteDate,
    validUntil: q.validUntil,
    expired: q.status !== 'CONVERTED' && q.status !== 'CANCELLED' && quotationExpired(q.validUntil, today()),
    customerReference: q.customerReference,
    status: q.status,
    netTotal: q.netTotal,
    vatTotal: q.vatTotal,
    grossTotal: q.grossTotal,
    exchangeRate: q.exchangeRate,
    baseGrossTotal: q.baseGrossTotal ?? q.grossTotal,
    maxDiscountPercent: q.maxDiscountPercent,
    notes: q.notes,
    approvalRequestId: q.approvalRequestId,
    approvedByLabel: q.approvedByLabel,
    orderId: q.orderId,
    cancelReason: q.cancelReason,
    createdByLabel: q.createdByLabel,
    lines: ls.map(l => ({
      id: l.id,
      lineNo: l.lineNo,
      lineType: l.lineType,
      description: l.description,
      quantity: l.quantity,
      uom: l.uom,
      unitPrice: l.unitPrice,
      discountPercent: l.discountPercent,
      taxCode: refs.codeOf(l.taxCodeId) ?? '',
      vatRate: l.vatRate,
      netAmount: l.netAmount,
      vatAmount: l.vatAmount,
      accountCode: refs.codeOf(l.accountId) ?? '',
      costCenter: refs.codeOf(l.costCenterId),
      profitCenter: refs.codeOf(l.profitCenterId)
    }))
  };
}

async function priceQuotation(db: Database, companyId: string, input: QuotationInput) {
  const validUntil = input.validUntil ?? addDays(input.quoteDate, QUOTATION_DEFAULT_VALIDITY_DAYS);
  const errors = quotationValidityErrors(input.quoteDate, validUntil);
  if (errors.length) throw o2cRefused(errors);
  const customer = await activeCustomer(db, companyId, input.customerId);
  // D-125: in the customer's currency at the rate on the quotation date; approved on its gross in the base currency.
  const base = await documentCurrency(db, companyId, customer.currency, input.quoteDate, 'quoting in this currency');
  const priced = await priceLines(db, companyId, input.quoteDate, input.lines, base.scale);
  const fx = { exchangeRate: base.rate, baseGrossTotal: base.foreign ? toBase(priced.gross, base.rate, base.base.scale) : priced.gross };
  return { customer, base, priced, fx, validUntil, maxDiscount: maxDiscountPercent(priced.lines) };
}

export async function createQuotation(db: Database, session: Session, companyId: string, input: QuotationInput) {
  const { customer, base, priced, fx, validUntil, maxDiscount } = await priceQuotation(db, companyId, input);
  return db.transaction(async tx => {
    const number = await allocateNumber(tx, companyId, 'QUO', yearOf(input.quoteDate));
    const [q] = await tx
      .insert(salesQuotations)
      .values({
        tenantId: session.tenantId,
        companyId,
        number,
        customerId: customer.id,
        currency: base.code,
        ...fx,
        quoteDate: input.quoteDate,
        validUntil,
        customerReference: input.customerReference ?? '',
        netTotal: priced.net,
        vatTotal: priced.vat,
        grossTotal: priced.gross,
        maxDiscountPercent: maxDiscount,
        notes: input.notes ?? '',
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    await tx.insert(salesQuotationLines).values(priced.lines.map(l => ({ ...l, quotationId: q!.id, companyId })));
    const dto = await quotationDto(tx, q!);
    await o2cAudit(tx, session, companyId, 'sales_quotation', q!.id, 'CREATE', null, dto);
    return dto;
  });
}

export async function updateQuotation(db: Database, session: Session, companyId: string, id: string, input: QuotationInput) {
  const { customer, base, priced, fx, validUntil, maxDiscount } = await priceQuotation(db, companyId, input);
  return db.transaction(async tx => {
    const before = await getQuotation(tx, companyId, id, true);
    if (before.status !== 'DRAFT') throw o2cRefused([`${before.number} is ${before.status.toLowerCase()}; only a draft can be edited (default D-114)`]);
    if (before.createdBy !== session.user.id) throw forbidden('not_creator', `Only ${before.createdByLabel}, who raised ${before.number}, can change it`);
    if (before.currency.trim() !== base.code) throw o2cRefused([`${before.number} is in ${before.currency.trim()}; a customer kept in ${base.code} needs a new quotation`]);
    const beforeDto = await quotationDto(tx, before);
    await tx.delete(salesQuotationLines).where(eq(salesQuotationLines.quotationId, id));
    const [q] = await tx
      .update(salesQuotations)
      .set({ customerId: customer.id, quoteDate: input.quoteDate, validUntil, customerReference: input.customerReference ?? '', notes: input.notes ?? '', netTotal: priced.net, vatTotal: priced.vat, grossTotal: priced.gross, ...fx, maxDiscountPercent: maxDiscount })
      .where(eq(salesQuotations.id, id))
      .returning();
    await tx.insert(salesQuotationLines).values(priced.lines.map(l => ({ ...l, quotationId: id, companyId })));
    const dto = await quotationDto(tx, q!);
    await o2cAudit(tx, session, companyId, 'sales_quotation', id, 'UPDATE', beforeDto, dto);
    return dto;
  });
}

/** Every quotation needs one approval on its gross before it can be converted (default D-112). */
export async function submitQuotation(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const q = await getQuotation(tx, companyId, id, true);
    if (q.status !== 'DRAFT') throw o2cRefused([`${q.number} is ${q.status.toLowerCase()}; only a draft can be submitted`]);
    if (q.createdBy !== session.user.id) throw forbidden('not_creator', `Only ${q.createdByLabel}, who raised ${q.number}, can submit it`);
    if (quotationExpired(q.validUntil, today())) throw o2cRefused([`${q.number} expired on ${q.validUntil}; change its validity first`]);
    if (compareDecimal(q.grossTotal, '0') <= 0) throw o2cRefused([`${q.number} has no value to approve`]);
    const discount = compareDecimal(q.maxDiscountPercent, '0', 4) > 0 ? `, largest discount ${Number(q.maxDiscountPercent)}%` : '';
    const [request] = await tx
      .insert(approvalRequests)
      .values({ tenantId: session.tenantId, companyId, documentType: QUOTATION_APPROVAL_TYPE, documentId: q.id, description: `Sales quotation ${q.number}${discount}`, amount: q.baseGrossTotal ?? q.grossTotal, currency: (await baseCurrencyOf(tx, companyId)).code, requestedBy: session.user.id })
      .returning();
    const [after] = await tx.update(salesQuotations).set({ status: 'SUBMITTED', approvalRequestId: request!.id }).where(eq(salesQuotations.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'sales_quotation', id, 'SUBMIT', { status: q.status }, { status: after!.status, approvalRequestId: request!.id, amount: q.grossTotal, maxDiscountPercent: q.maxDiscountPercent });
    return quotationDto(tx, after!);
  });
}

/** One approval by someone other than the creator, with APPROVE and within their limit (D-112, D-26). Rejection returns it to draft. */
export async function decideQuotation(db: Database, session: Session, companyId: string, id: string, approve: boolean, note: string | undefined) {
  return db.transaction(async tx => {
    const q = await getQuotation(tx, companyId, id, true);
    if (q.status !== 'SUBMITTED' || !q.approvalRequestId) throw o2cRefused([`${q.number} is ${q.status.toLowerCase()}; it is not waiting for approval`]);
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, q.approvalRequestId)).for('update');
    if (!request || request.status !== 'PENDING') throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
    const base = await baseCurrencyOf(tx, companyId);
    if (request.currency.trim() !== base.code) throw new AppError(422, 'approval_currency_unsupported', `Approval limits are in ${base.code}; this quotation is in ${request.currency}`);
    const baseGross = q.baseGrossTotal ?? q.grossTotal;
    if (compareDecimal(request.amount, baseGross) !== 0) throw o2cRefused([`The approval request of ${q.number} is for ${request.amount}, but the quotation is for ${baseGross} in ${base.code}`]);
    const decision = decideApproval(session.principal!, { id: request.id, companyId, type: QUOTATION_APPROVAL_TYPE, amount: baseGross, createdBy: q.createdBy });
    if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), decision.message);
    await tx
      .update(approvalRequests)
      .set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null })
      .where(eq(approvalRequests.id, request.id));
    const [after] = await tx
      .update(salesQuotations)
      .set(approve ? { status: 'APPROVED', approvedBy: session.user.id, approvedByLabel: session.actorLabel } : { status: 'DRAFT', approvalRequestId: null })
      .where(eq(salesQuotations.id, id))
      .returning();
    await o2cAudit(tx, session, companyId, 'approval_request', request.id, approve ? 'APPROVE' : 'REJECT', { status: 'PENDING' }, { status: approve ? 'APPROVED' : 'REJECTED', decisionNote: note ?? null });
    await o2cAudit(tx, session, companyId, 'sales_quotation', id, approve ? 'APPROVE' : 'REJECT', { status: q.status }, { status: after!.status, note: note ?? null });
    return quotationDto(tx, after!);
  });
}

/** Cancels a quotation not yet converted (the customer declined, or it is replaced after approval, D-114): its creator, or a quote.approve holder. An open request goes with it. */
export async function cancelQuotation(db: Database, session: Session, companyId: string, id: string, reason: string, mayCancelOthers: boolean) {
  return db.transaction(async tx => {
    const q = await getQuotation(tx, companyId, id, true);
    if (q.status === 'CANCELLED' || q.status === 'CONVERTED') throw o2cRefused([`${q.number} is already ${q.status.toLowerCase()}`]);
    if (q.createdBy !== session.user.id && !mayCancelOthers) throw forbidden('not_creator', `Only ${q.createdByLabel}, who raised ${q.number}, or a quotation approver can cancel it`);
    if (q.approvalRequestId) {
      await tx
        .update(approvalRequests)
        .set({ status: 'CANCELLED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: reason })
        .where(and(eq(approvalRequests.id, q.approvalRequestId), eq(approvalRequests.status, 'PENDING')));
    }
    const [after] = await tx.update(salesQuotations).set({ status: 'CANCELLED', cancelReason: reason }).where(eq(salesQuotations.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'sales_quotation', id, 'CANCEL', { status: q.status }, { status: after!.status, reason });
    return quotationDto(tx, after!);
  });
}

/**
 * Converts an approved quotation, whole, into one draft sales order for the same customer at the quoted prices and discounts
 * (D-113). The order is dated today (or the given date, never after the quotation's last valid day); its tax codes are checked again
 * on that date, and it is credit-checked when it is submitted, like any other order.
 */
export async function convertQuotation(db: Database, session: Session, companyId: string, id: string, input: { orderDate?: string | undefined }) {
  return db.transaction(async tx => {
    const q = await getQuotation(tx, companyId, id, true);
    if (q.status !== 'APPROVED' || !q.approvalRequestId) throw o2cRefused([`${q.number} is ${q.status.toLowerCase()}; only an approved quotation can be converted`]);
    const orderDate = input.orderDate ?? today();
    if (orderDate < q.quoteDate) throw o2cRefused([`The order cannot be dated before the quotation (${q.quoteDate})`]);
    if (quotationExpired(q.validUntil, orderDate)) throw o2cRefused([`${q.number} expired on ${q.validUntil}; cancel it and quote again (default D-113)`]);
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, q.approvalRequestId));
    if (!request || request.status !== 'APPROVED' || request.documentType !== QUOTATION_APPROVAL_TYPE || request.documentId !== q.id || compareDecimal(request.amount, q.baseGrossTotal ?? q.grossTotal) !== 0 || request.decidedBy === q.createdBy) {
      throw o2cRefused([`${q.number} has no valid approval for ${q.baseGrossTotal ?? q.grossTotal}`]);
    }
    const lines = await quotationLines(tx, id);
    const refs = await lineReferences(tx, companyId);
    const order = await createOrder(tx, session, companyId, {
      customerId: q.customerId,
      orderDate,
      customerReference: q.customerReference,
      notes: q.notes ? `From quotation ${q.number}: ${q.notes}` : `From quotation ${q.number}`,
      lines: lines.map(l => ({
        lineType: l.lineType,
        description: l.description,
        quantity: l.quantity,
        uom: l.uom,
        unitPrice: l.unitPrice,
        discountPercent: l.discountPercent,
        taxCode: refs.codeOf(l.taxCodeId) ?? '',
        accountCode: refs.codeOf(l.accountId) ?? '',
        costCenter: refs.codeOf(l.costCenterId) ?? undefined,
        profitCenter: refs.codeOf(l.profitCenterId) ?? undefined
      }))
    });
    const [after] = await tx.update(salesQuotations).set({ status: 'CONVERTED', orderId: order.id }).where(eq(salesQuotations.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'sales_quotation', id, 'CONVERT', { status: q.status }, { status: after!.status, orderId: order.id, orderNumber: order.number });
    return { quotation: await quotationDto(tx, after!, lines), salesOrder: order };
  });
}

export async function listQuotations(db: Database, companyId: string, filter: { status?: Quotation['status'] | undefined; customerId?: string | undefined }) {
  const rows = await db
    .select()
    .from(salesQuotations)
    .where(and(eq(salesQuotations.companyId, companyId), filter.status ? eq(salesQuotations.status, filter.status) : undefined, filter.customerId ? eq(salesQuotations.customerId, filter.customerId) : undefined))
    .orderBy(desc(salesQuotations.createdAt))
    .limit(200);
  return Promise.all(rows.map(q => quotationDto(db, q)));
}
