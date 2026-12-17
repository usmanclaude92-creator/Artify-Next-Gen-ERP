import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DUNNING_HOLD_DAYS, QUANTITY_SCALE, compareDecimal, creditCheck, decideApproval, salesLineAmounts, subtractDecimal, sumDecimal, type CreditCheck } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { approvalRequests, arOpenItems, customerInvoices, customers, deliveryNotes, salesOrderLines, salesOrders } from '../db/schema.ts';
import { conflict, forbidden, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { oldestOverdueDays } from './dunning.ts';
import { baseCurrencyOf, currencyScale, documentCurrency, lineReferences, o2cAudit, o2cRefused, taxCodeOn, toBase, yearOf } from './common.ts';
import { arSettledBase } from '../db/settledBase.ts';

// Sales orders (plan T-18a, defaults D-89, D-91, D-92, D-97): free-text lines with a revenue account and a tax code, priced per
// line; the credit check runs on the server when the order is submitted and again when it is released. Over the limit (or for a
// customer on a manual hold) the order goes on credit hold and is released only through an approval request decided by a
// credit.release holder who is not its creator, within their limit, measured on the order's gross (D-91).

export const CREDIT_RELEASE_TYPE = 'sales_order_credit_release';

type Order = typeof salesOrders.$inferSelect;
type OrderLine = typeof salesOrderLines.$inferSelect;
type Customer = typeof customers.$inferSelect;

export interface OrderLineInput {
  lineType?: 'GOODS' | 'SERVICE' | undefined;
  description: string;
  quantity: string;
  uom: string;
  unitPrice: string;
  discountPercent?: string | undefined;
  taxCode: string;
  accountCode: string;
  costCenter?: string | undefined;
  profitCenter?: string | undefined;
}

export interface OrderInput {
  customerId: string;
  orderDate: string;
  customerReference?: string | undefined;
  notes?: string | undefined;
  lines: OrderLineInput[];
}

export async function getOrder(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(salesOrders).where(and(eq(salesOrders.id, id), eq(salesOrders.companyId, companyId)));
  const [so] = lock ? await query.for('update') : await query;
  if (!so) throw notFound('Sales order');
  return so;
}

export async function orderLines(db: Database, orderId: string, lock = false) {
  const query = db.select().from(salesOrderLines).where(eq(salesOrderLines.orderId, orderId)).orderBy(asc(salesOrderLines.lineNo));
  return lock ? await query.for('update') : await query;
}

/** Gross (VAT included) of what is not yet invoiced on these lines, priced as the order prices them (D-91). */
export function uninvoicedGross(lines: Pick<OrderLine, 'quantity' | 'invoicedQty' | 'unitPrice' | 'discountPercent' | 'vatRate'>[], scale: number): string {
  return sumDecimal(
    lines.map(l => {
      const remaining = subtractDecimal(l.quantity, l.invoicedQty, QUANTITY_SCALE);
      if (compareDecimal(remaining, '0', QUANTITY_SCALE) <= 0) return '0';
      return salesLineAmounts({ quantity: remaining, unitPrice: l.unitPrice, discountPercent: l.discountPercent, vatRate: l.vatRate }, scale).gross;
    }),
    scale
  );
}

export async function orderDto(db: Database, so: Order, lines?: OrderLine[]) {
  const ls = lines ?? (await orderLines(db, so.id));
  const [customer] = await db.select().from(customers).where(eq(customers.id, so.customerId));
  const refs = await lineReferences(db, so.companyId);
  const scale = await currencyScale(db, so.currency);
  return {
    id: so.id,
    number: so.number,
    customerId: so.customerId,
    customerName: customer?.name ?? '',
    currency: so.currency.trim(),
    orderDate: so.orderDate,
    customerReference: so.customerReference,
    status: so.status,
    netTotal: so.netTotal,
    vatTotal: so.vatTotal,
    grossTotal: so.grossTotal,
    exchangeRate: so.exchangeRate,
    baseGrossTotal: so.baseGrossTotal ?? so.grossTotal,
    uninvoicedGross: uninvoicedGross(ls, scale),
    notes: so.notes,
    creditExposure: so.creditExposure,
    creditLimitChecked: so.creditLimitChecked,
    creditCheckedAt: so.creditCheckedAt?.toISOString() ?? null,
    creditRequestId: so.creditRequestId,
    releasedByLabel: so.releasedByLabel,
    releasedAt: so.releasedAt?.toISOString() ?? null,
    closedByLabel: so.closedByLabel,
    closedAt: so.closedAt?.toISOString() ?? null,
    closeReason: so.closeReason,
    createdByLabel: so.createdByLabel,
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
      profitCenter: refs.codeOf(l.profitCenterId),
      deliveredQty: l.deliveredQty,
      invoicedQty: l.invoicedQty
    }))
  };
}

/** Checks the lines against the chart, tax codes and dimensions on the order date and prices them per line (D-89, D-96, D-97). */
export async function priceLines(db: Database, companyId: string, orderDate: string, lines: OrderLineInput[], scale: number) {
  const errors: string[] = [];
  const refs = await lineReferences(db, companyId);
  const priced = lines.map((l, i) => {
    const where = `Line ${i + 1}`;
    const account = refs.revenueAccount(l.accountCode, where, errors);
    const tax = taxCodeOn(refs.taxes, l.taxCode, orderDate, where, errors);
    const costCenterId = refs.dimension(l.costCenter, 'COST_CENTER', where, errors);
    const profitCenterId = refs.dimension(l.profitCenter, 'PROFIT_CENTER', where, errors);
    const vatRate = tax?.rate ?? '0';
    const discountPercent = l.discountPercent ?? '0';
    if (compareDecimal(discountPercent, '100', 4) > 0) errors.push(`${where}: a discount is at most 100 percent`);
    const amounts = salesLineAmounts({ quantity: l.quantity, unitPrice: l.unitPrice, discountPercent, vatRate }, scale);
    return {
      lineNo: i + 1,
      lineType: l.lineType ?? 'GOODS',
      description: l.description,
      quantity: l.quantity,
      uom: l.uom,
      unitPrice: l.unitPrice,
      discountPercent,
      taxCodeId: tax?.id ?? '',
      vatRate,
      netAmount: amounts.net,
      vatAmount: amounts.vat,
      accountId: account?.id ?? '',
      costCenterId,
      profitCenterId
    };
  });
  if (errors.length) throw o2cRefused(errors);
  const net = sumDecimal(priced.map(l => l.netAmount), scale);
  const vat = sumDecimal(priced.map(l => l.vatAmount), scale);
  return { lines: priced, net, vat, gross: sumDecimal([net, vat], scale) };
}

export async function activeCustomer(db: Database, companyId: string, customerId: string) {
  const [customer] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!customer) throw notFound('Customer');
  if (customer.status !== 'ACTIVE') throw o2cRefused([`Customer ${customer.code} is ${customer.status.toLowerCase()}`]);
  return customer;
}

export async function createOrder(db: Database, session: Session, companyId: string, input: OrderInput) {
  const customer = await activeCustomer(db, companyId, input.customerId);
  // D-125: in the customer's currency, priced at its decimals, with the rate on the order date and the gross in the base currency.
  const dc = await documentCurrency(db, companyId, customer.currency, input.orderDate, 'pricing this order');
  const priced = await priceLines(db, companyId, input.orderDate, input.lines, dc.scale);
  const fx = { exchangeRate: dc.rate, baseGrossTotal: dc.foreign ? toBase(priced.gross, dc.rate, dc.base.scale) : priced.gross };
  return db.transaction(async tx => {
    const number = await allocateNumber(tx, companyId, 'SO', yearOf(input.orderDate));
    const [so] = await tx
      .insert(salesOrders)
      .values({
        tenantId: session.tenantId,
        companyId,
        number,
        customerId: customer.id,
        currency: dc.code,
        ...fx,
        orderDate: input.orderDate,
        customerReference: input.customerReference ?? '',
        netTotal: priced.net,
        vatTotal: priced.vat,
        grossTotal: priced.gross,
        notes: input.notes ?? '',
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    await tx.insert(salesOrderLines).values(priced.lines.map(l => ({ ...l, orderId: so!.id, companyId })));
    const dto = await orderDto(tx, so!);
    await o2cAudit(tx, session, companyId, 'sales_order', so!.id, 'CREATE', null, dto);
    return dto;
  });
}

export async function updateOrder(db: Database, session: Session, companyId: string, id: string, input: OrderInput) {
  const customer = await activeCustomer(db, companyId, input.customerId);
  // D-125: in the customer's currency, priced at its decimals, with the rate on the order date and the gross in the base currency.
  const dc = await documentCurrency(db, companyId, customer.currency, input.orderDate, 'pricing this order');
  const priced = await priceLines(db, companyId, input.orderDate, input.lines, dc.scale);
  const fx = { exchangeRate: dc.rate, baseGrossTotal: dc.foreign ? toBase(priced.gross, dc.rate, dc.base.scale) : priced.gross };
  return db.transaction(async tx => {
    const before = await getOrder(tx, companyId, id, true);
    if (before.status !== 'DRAFT') throw o2cRefused([`${before.number} is ${before.status.toLowerCase()}; only a draft can be edited`]);
    if (before.currency.trim() !== dc.code) throw o2cRefused([`${before.number} is in ${before.currency.trim()}; a customer kept in ${dc.code} needs a new order`]);
    const beforeDto = await orderDto(tx, before);
    await tx.delete(salesOrderLines).where(eq(salesOrderLines.orderId, id));
    const [so] = await tx
      .update(salesOrders)
      .set({ customerId: customer.id, orderDate: input.orderDate, customerReference: input.customerReference ?? '', notes: input.notes ?? '', netTotal: priced.net, vatTotal: priced.vat, grossTotal: priced.gross, ...fx })
      .where(eq(salesOrders.id, id))
      .returning();
    await tx.insert(salesOrderLines).values(priced.lines.map(l => ({ ...l, orderId: id, companyId })));
    const dto = await orderDto(tx, so!);
    await o2cAudit(tx, session, companyId, 'sales_order', id, 'UPDATE', beforeDto, dto);
    return dto;
  });
}

/** The customer's exposure without `excludeOrderId` (D-91): what is still open on AR items (settled amounts excluded; unapplied receipts do not lower it, D-102) plus the uninvoiced gross of approved and released orders. */
export async function exposureParts(db: Database, companyId: string, customerId: string, excludeOrderId: string | null, scale: number) {
  const [open] = await db
    .select({ total: sql<string>`coalesce(sum(${arOpenItems.baseAmount} - ${arSettledBase}), 0)::text` })
    .from(arOpenItems)
    .where(and(eq(arOpenItems.companyId, companyId), eq(arOpenItems.customerId, customerId), eq(arOpenItems.status, 'OPEN')));
  const orders = await db
    .select({ id: salesOrders.id, currency: salesOrders.currency, rate: salesOrders.exchangeRate })
    .from(salesOrders)
    .where(and(eq(salesOrders.companyId, companyId), eq(salesOrders.customerId, customerId), inArray(salesOrders.status, ['APPROVED', 'RELEASED']), excludeOrderId ? ne(salesOrders.id, excludeOrderId) : undefined));
  const lines = orders.length ? await db.select().from(salesOrderLines).where(inArray(salesOrderLines.orderId, orders.map(o => o.id))) : [];
  // D-125: each order's uninvoiced gross in the base currency at its own rate.
  const perOrder: string[] = [];
  for (const o of orders) {
    const docScale = await currencyScale(db, o.currency);
    perOrder.push(toBase(uninvoicedGross(lines.filter(l => l.orderId === o.id), docScale), o.rate, scale));
  }
  return { openItems: sumDecimal([open!.total], scale), otherOrders: sumDecimal(perOrder, scale) };
}

export async function customerCredit(db: Database, companyId: string, customer: Customer) {
  const base = await baseCurrencyOf(db, companyId);
  const parts = await exposureParts(db, companyId, customer.id, null, base.scale);
  const overdue = await oldestOverdueDays(db, companyId, customer.id);
  const check = creditCheck({ creditLimit: customer.creditLimit, openItems: parts.openItems, otherOrders: parts.otherOrders, orderAmount: '0', onHold: customer.creditHold, oldestOverdueDays: overdue }, base.scale);
  return { customerId: customer.id, currency: base.code, creditLimit: customer.creditLimit, openItems: parts.openItems, openOrders: parts.otherOrders, exposure: check.exposure, available: check.available, creditHold: customer.creditHold, creditHoldReason: customer.creditHoldReason, oldestOverdueDays: overdue, overdueHold: overdue > DUNNING_HOLD_DAYS };
}

/** Runs the credit check of an order; within the limit returns the check, otherwise puts the order on hold with a release request. */
async function checkCredit(tx: Database, session: Session, companyId: string, so: Order, lines: OrderLine[], within: Order['status']): Promise<{ order: Order; check: CreditCheck }> {
  const base = await baseCurrencyOf(tx, companyId);
  const [customer] = await tx.select().from(customers).where(eq(customers.id, so.customerId)).for('update');
  if (!customer || customer.status !== 'ACTIVE') throw o2cRefused([`Customer ${customer?.code ?? ''} is ${customer?.status.toLowerCase() ?? 'missing'}`]);
  const parts = await exposureParts(tx, companyId, customer.id, so.id, base.scale);
  // D-118: an invoice more than DUNNING_HOLD_DAYS overdue puts every new order on credit hold until it is paid or released.
  const overdue = await oldestOverdueDays(tx, companyId, customer.id);
  const check = creditCheck({ creditLimit: customer.creditLimit, openItems: parts.openItems, otherOrders: parts.otherOrders, orderAmount: toBase(uninvoicedGross(lines, await currencyScale(tx, so.currency)), so.exchangeRate, base.scale), onHold: customer.creditHold, oldestOverdueDays: overdue }, base.scale);
  const recorded = { creditExposure: check.exposure, creditLimitChecked: customer.creditLimit, creditCheckedAt: new Date() };
  if (check.withinLimit) {
    const released = within === 'RELEASED' ? { releasedBy: session.user.id, releasedByLabel: session.actorLabel, releasedAt: new Date() } : {};
    const [order] = await tx.update(salesOrders).set({ status: within, ...recorded, ...released }).where(eq(salesOrders.id, so.id)).returning();
    return { order: order!, check };
  }
  const [request] = await tx
    .insert(approvalRequests)
    .values({ tenantId: session.tenantId, companyId, documentType: CREDIT_RELEASE_TYPE, documentId: so.id, description: `Credit release of sales order ${so.number}: ${check.reasons.join('; ')}`.slice(0, 500), amount: so.baseGrossTotal ?? so.grossTotal, currency: base.code, requestedBy: session.user.id })
    .returning();
  const [order] = await tx.update(salesOrders).set({ status: 'ON_CREDIT_HOLD', creditRequestId: request!.id, ...recorded }).where(eq(salesOrders.id, so.id)).returning();
  return { order: order!, check };
}

/** Submits a draft (D-92: no approval unless the credit check fails): APPROVED within the limit, otherwise ON_CREDIT_HOLD. */
export async function submitOrder(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const so = await getOrder(tx, companyId, id, true);
    if (so.status !== 'DRAFT') throw o2cRefused([`${so.number} is ${so.status.toLowerCase()}; only a draft can be submitted`]);
    if (compareDecimal(so.grossTotal, '0') <= 0) throw o2cRefused([`${so.number} has no value`]);
    const lines = await orderLines(tx, id);
    const { order, check } = await checkCredit(tx, session, companyId, so, lines, 'APPROVED');
    await o2cAudit(tx, session, companyId, 'sales_order', id, 'SUBMIT', { status: so.status }, { status: order.status, exposure: check.exposure, limit: order.creditLimitChecked, reasons: check.reasons });
    return { ...(await orderDto(tx, order, lines)), creditCheck: check };
  });
}

/** Releases an approved order for delivery and invoicing after checking credit again (D-91); over the limit it goes on hold. */
export async function releaseOrder(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const so = await getOrder(tx, companyId, id, true);
    if (so.status !== 'APPROVED') throw o2cRefused([`${so.number} is ${so.status.toLowerCase()}; only an approved order can be released`]);
    const lines = await orderLines(tx, id);
    const { order, check } = await checkCredit(tx, session, companyId, so, lines, 'RELEASED');
    await o2cAudit(tx, session, companyId, 'sales_order', id, order.status === 'RELEASED' ? 'RELEASE' : 'CREDIT_HOLD', { status: so.status }, { status: order.status, exposure: check.exposure, limit: order.creditLimitChecked, reasons: check.reasons });
    return { ...(await orderDto(tx, order, lines)), creditCheck: check };
  });
}

/**
 * Decides the credit release of an order on hold (D-91): one approval by a credit.release holder other than the order's creator,
 * within their limit, for the order's gross. Approved, the order is RELEASED; rejected, it goes back to DRAFT.
 */
export async function decideCreditRelease(db: Database, session: Session, companyId: string, id: string, approve: boolean, note: string | undefined) {
  return db.transaction(async tx => {
    const so = await getOrder(tx, companyId, id, true);
    if (so.status !== 'ON_CREDIT_HOLD' || !so.creditRequestId) throw o2cRefused([`${so.number} is ${so.status.toLowerCase()}; it is not on credit hold`]);
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, so.creditRequestId)).for('update');
    if (!request || request.status !== 'PENDING') throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
    // D-125: credit approvals are decided in the base currency.
    const baseGross = so.baseGrossTotal ?? so.grossTotal;
    if (compareDecimal(request.amount, baseGross) !== 0) throw o2cRefused([`The release request of ${so.number} is for ${request.amount}, but the order is for ${baseGross} in the base currency`]);
    const decision = decideApproval(session.principal!, { id: request.id, companyId, type: CREDIT_RELEASE_TYPE, amount: baseGross, createdBy: so.createdBy });
    if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), decision.message);
    await tx
      .update(approvalRequests)
      .set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null })
      .where(eq(approvalRequests.id, request.id));
    const [after] = await tx
      .update(salesOrders)
      .set(approve ? { status: 'RELEASED', releasedBy: session.user.id, releasedByLabel: session.actorLabel, releasedAt: new Date() } : { status: 'DRAFT', creditRequestId: null })
      .where(eq(salesOrders.id, id))
      .returning();
    await o2cAudit(tx, session, companyId, 'approval_request', request.id, approve ? 'APPROVE' : 'REJECT', { status: 'PENDING' }, { status: approve ? 'APPROVED' : 'REJECTED', decisionNote: note ?? null });
    await o2cAudit(tx, session, companyId, 'sales_order', id, approve ? 'CREDIT_RELEASE' : 'CREDIT_REJECT', { status: so.status }, { status: after!.status, note: note ?? null });
    return orderDto(tx, after!);
  });
}

async function draftDocuments(tx: Database, orderId: string) {
  const [d, i] = await Promise.all([
    tx.select({ number: deliveryNotes.number }).from(deliveryNotes).where(and(eq(deliveryNotes.orderId, orderId), eq(deliveryNotes.status, 'DRAFT'))),
    tx.select({ id: customerInvoices.id }).from(customerInvoices).where(and(eq(customerInvoices.orderId, orderId), eq(customerInvoices.status, 'DRAFT')))
  ]);
  return [...d.map(x => x.number), ...i.map(() => 'a draft invoice')];
}

/** Cancels an order nothing has been delivered or invoiced against; an open release request is cancelled with it. */
export async function cancelOrder(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const so = await getOrder(tx, companyId, id, true);
    if (so.status === 'CANCELLED' || so.status === 'CLOSED') throw o2cRefused([`${so.number} is already ${so.status.toLowerCase()}`]);
    const lines = await orderLines(tx, id, true);
    if (lines.some(l => compareDecimal(l.deliveredQty, '0', 3) > 0 || compareDecimal(l.invoicedQty, '0', 3) > 0)) throw o2cRefused([`${so.number} has deliveries or invoices against it; close it instead`]);
    const drafts = await draftDocuments(tx, id);
    if (drafts.length) throw o2cRefused([`Draft documents are open against ${so.number} (${drafts.join(', ')}); cancel them first`]);
    if (so.creditRequestId) {
      await tx.update(approvalRequests).set({ status: 'CANCELLED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: reason }).where(and(eq(approvalRequests.id, so.creditRequestId), eq(approvalRequests.status, 'PENDING')));
    }
    const [after] = await tx.update(salesOrders).set({ status: 'CANCELLED' }).where(eq(salesOrders.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'sales_order', id, 'CANCEL', { status: so.status }, { status: after!.status, reason });
    return orderDto(tx, after!, lines);
  });
}

/**
 * Closes a released order: what was never delivered or invoiced is short-closed and leaves the credit exposure. Refused while goods
 * were delivered but not invoiced, or a draft delivery or invoice is open. Closing is final.
 */
export async function closeOrder(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const so = await getOrder(tx, companyId, id, true);
    if (so.status !== 'RELEASED') throw o2cRefused([`${so.number} is ${so.status.toLowerCase()}; only a released order can be closed`]);
    const lines = await orderLines(tx, id, true);
    const errors = lines.filter(l => l.lineType === 'GOODS' && compareDecimal(l.deliveredQty, l.invoicedQty, 3) > 0).map(l => `Line ${l.lineNo}: ${subtractDecimal(l.deliveredQty, l.invoicedQty, 3)} delivered but not invoiced`);
    const drafts = await draftDocuments(tx, id);
    if (drafts.length) errors.push(`Draft documents are open against ${so.number} (${drafts.join(', ')}); post or cancel them first`);
    if (errors.length) throw o2cRefused(errors);
    const [after] = await tx.update(salesOrders).set({ status: 'CLOSED', closedBy: session.user.id, closedByLabel: session.actorLabel, closedAt: new Date(), closeReason: reason }).where(eq(salesOrders.id, id)).returning();
    const shortClosed = lines.filter(l => compareDecimal(l.invoicedQty, l.quantity, 3) < 0).map(l => ({ lineNo: l.lineNo, quantity: subtractDecimal(l.quantity, l.invoicedQty, 3) }));
    await o2cAudit(tx, session, companyId, 'sales_order', id, 'CLOSE', { status: so.status }, { status: 'CLOSED', reason, shortClosed });
    return orderDto(tx, after!, lines);
  });
}

export async function listOrders(db: Database, companyId: string, filter: { status?: Order['status'] | undefined; customerId?: string | undefined }) {
  const rows = await db
    .select()
    .from(salesOrders)
    .where(and(eq(salesOrders.companyId, companyId), filter.status ? eq(salesOrders.status, filter.status) : undefined, filter.customerId ? eq(salesOrders.customerId, filter.customerId) : undefined))
    .orderBy(desc(salesOrders.createdAt))
    .limit(200);
  return Promise.all(rows.map(so => orderDto(db, so)));
}

/** Refuses document work unless the order is released (deliveries and invoices are made only against a released order). */
export async function assertReleased(db: Database, companyId: string, orderId: string, lock = false) {
  const so = await getOrder(db, companyId, orderId, lock);
  if (so.status !== 'RELEASED') throw o2cRefused([`${so.number} is ${so.status.toLowerCase().replace(/_/g, ' ')}; deliveries and invoices are made only against a released order`]);
  return so;
}
