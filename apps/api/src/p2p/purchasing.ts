import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { closeBlockers, compareDecimal, convertToBase, decideApproval, lineAmounts, shortClosedQty, subtractDecimal, sumDecimal } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { approvalRequests, financeDimensions, glAccounts, goodsReceipts, purchaseOrderLines, purchaseOrders, purchaseRequisitions, purchaseReturns, supplierCreditNotes, supplierInvoices, suppliers, taxCodes } from '../db/schema.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { apAccountFor, baseCurrencyOf, currencyScaleOf, p2pAudit, p2pRefused, pgCode, rateInForce, settingsOf, sodRefused, yearOf } from './common.ts';

// Suppliers and purchase orders (plan T-17a, defaults D-41, D-44 to D-48, D-51).

export const PO_APPROVAL_TYPE = 'purchase_order';

type Supplier = typeof suppliers.$inferSelect;
type PurchaseOrder = typeof purchaseOrders.$inferSelect;
type PurchaseOrderLine = typeof purchaseOrderLines.$inferSelect;

export interface SupplierInput {
  code: string;
  name: string;
  nameAr?: string | undefined;
  vatNumber?: string | undefined;
  crNumber?: string | undefined;
  country: string;
  paymentTermsDays: number;
  /** T-17f (D-76): the currency the supplier invoices in; the base currency when left out. Fixed once the supplier exists. */
  currency?: string | undefined;
}

export const supplierDto = (s: Supplier) => ({
  id: s.id,
  code: s.code,
  name: s.name,
  nameAr: s.nameAr,
  vatNumber: s.vatNumber,
  crNumber: s.crNumber,
  country: s.country,
  currency: s.currency.trim(),
  paymentTermsDays: s.paymentTermsDays,
  status: s.status
});

export async function listSuppliers(db: Database, companyId: string) {
  return (await db.select().from(suppliers).where(eq(suppliers.companyId, companyId)).orderBy(asc(suppliers.code))).map(supplierDto);
}

const duplicateSupplier = (error: unknown) => {
  if (pgCode(error) === '23505') return conflict('supplier_exists', 'A supplier with this code or VAT number already exists in this company');
  return error;
};

export async function createSupplier(db: Database, session: Session, companyId: string, input: SupplierInput) {
  const base = await baseCurrencyOf(db, companyId);
  const currency = (input.currency ?? base.code).trim().toUpperCase();
  if (currency !== base.code) {
    await currencyScaleOf(db, currency);
    await apAccountFor(db, companyId, currency, base.code, await settingsOf(db, companyId));
  }
  try {
    return await db.transaction(async tx => {
      const [row] = await tx
        .insert(suppliers)
        .values({ ...input, nameAr: input.nameAr ?? null, vatNumber: input.vatNumber ?? null, crNumber: input.crNumber ?? null, tenantId: session.tenantId, companyId, currency, createdBy: session.user.id, createdByLabel: session.actorLabel })
        .returning();
      await p2pAudit(tx, session, companyId, 'supplier', row!.id, 'CREATE', null, supplierDto(row!));
      return supplierDto(row!);
    });
  } catch (error) {
    throw duplicateSupplier(error);
  }
}

export async function updateSupplier(db: Database, session: Session, companyId: string, id: string, patch: Partial<Omit<SupplierInput, 'code' | 'country'>> & { status?: Supplier['status'] }) {
  const [before] = await db.select().from(suppliers).where(and(eq(suppliers.id, id), eq(suppliers.companyId, companyId)));
  if (!before) throw notFound('Supplier');
  try {
    return await db.transaction(async tx => {
      const [after] = await tx.update(suppliers).set(patch).where(eq(suppliers.id, id)).returning();
      await p2pAudit(tx, session, companyId, 'supplier', id, 'UPDATE', supplierDto(before), supplierDto(after!));
      return supplierDto(after!);
    });
  } catch (error) {
    throw duplicateSupplier(error);
  }
}

// ---------- purchase orders ----------

export interface PoLineInput {
  description: string;
  quantity: string;
  uom: string;
  unitPrice: string;
  taxCode: string;
  accountCode: string;
  costCenter?: string | undefined;
  profitCenter?: string | undefined;
  /** GOODS (default) or SERVICE (T-17e, D-68). */
  lineType?: 'GOODS' | 'SERVICE' | undefined;
  /** Receipts of this line need an inspection before they post (goods only, default off, D-71). */
  inspectionRequired?: boolean | undefined;
  /** Set only by converting a requisition (T-17c, D-58); never taken from a request body. */
  requisitionLineId?: string | undefined;
}

export interface PoInput {
  supplierId: string;
  orderDate: string;
  notes?: string | undefined;
  lines: PoLineInput[];
}

export async function getPurchaseOrder(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.companyId, companyId)));
  const [po] = lock ? await query.for('update') : await query;
  if (!po) throw notFound('Purchase order');
  return po;
}

export async function poLines(db: Database, poId: string, lock = false) {
  const query = db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId)).orderBy(asc(purchaseOrderLines.lineNo));
  return lock ? await query.for('update') : await query;
}

export async function poDto(db: Database, po: PurchaseOrder, lines?: PurchaseOrderLine[]) {
  const ls = lines ?? (await poLines(db, po.id));
  const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, po.supplierId));
  const accountIds = [...new Set(ls.map(l => l.accountId))];
  const taxIds = [...new Set(ls.map(l => l.taxCodeId))];
  const dimIds = [...new Set(ls.flatMap(l => [l.costCenterId, l.profitCenterId]).filter((x): x is string => !!x))];
  const accounts = accountIds.length ? await db.select({ id: glAccounts.id, code: glAccounts.code }).from(glAccounts).where(inArray(glAccounts.id, accountIds)) : [];
  const taxes = taxIds.length ? await db.select({ id: taxCodes.id, code: taxCodes.code }).from(taxCodes).where(inArray(taxCodes.id, taxIds)) : [];
  const dims = dimIds.length ? await db.select({ id: financeDimensions.id, code: financeDimensions.code }).from(financeDimensions).where(inArray(financeDimensions.id, dimIds)) : [];
  const codeOf = (list: { id: string; code: string }[], id: string | null) => (id ? (list.find(x => x.id === id)?.code ?? null) : null);
  const [requisition] = await db.select({ id: purchaseRequisitions.id, number: purchaseRequisitions.number }).from(purchaseRequisitions).where(eq(purchaseRequisitions.poId, po.id));
  return {
    id: po.id,
    number: po.number,
    supplierId: po.supplierId,
    supplierName: supplier?.name ?? '',
    currency: po.currency.trim(),
    orderDate: po.orderDate,
    status: po.status,
    netTotal: po.netTotal,
    vatTotal: po.vatTotal,
    grossTotal: po.grossTotal,
    exchangeRate: po.exchangeRate,
    baseGrossTotal: po.baseGrossTotal ?? po.grossTotal,
    notes: po.notes,
    approvalRequestId: po.approvalRequestId,
    approvedByLabel: po.approvedByLabel,
    issuedAt: po.issuedAt?.toISOString() ?? null,
    closedByLabel: po.closedByLabel,
    closedAt: po.closedAt?.toISOString() ?? null,
    closeReason: po.closeReason,
    createdByLabel: po.createdByLabel,
    requisitionId: requisition?.id ?? null,
    requisitionNumber: requisition?.number ?? null,
    lines: ls.map(l => ({
      id: l.id,
      lineNo: l.lineNo,
      description: l.description,
      quantity: l.quantity,
      uom: l.uom,
      unitPrice: l.unitPrice,
      netAmount: l.netAmount,
      taxCode: codeOf(taxes, l.taxCodeId) ?? '',
      vatRate: l.vatRate,
      vatAmount: l.vatAmount,
      accountCode: codeOf(accounts, l.accountId) ?? '',
      costCenter: codeOf(dims, l.costCenterId),
      profitCenter: codeOf(dims, l.profitCenterId),
      receivedQty: l.receivedQty,
      receivedValue: l.receivedValue,
      invoicedQty: l.invoicedQty,
      clearedValue: l.clearedValue,
      receivedBase: l.receivedBase,
      clearedBase: l.clearedBase,
      requisitionLineId: l.requisitionLineId,
      lineType: l.lineType,
      inspectionRequired: l.inspectionRequired
    }))
  };
}

/** Checks the lines against the chart, tax codes and dimensions on the order date and prices them (D-41, D-47, D-51). */
export async function priceLines(db: Database, companyId: string, orderDate: string, lines: PoLineInput[], scale: number) {
  const errors: string[] = [];
  const accounts = await db.select().from(glAccounts).where(eq(glAccounts.companyId, companyId));
  const taxes = await db.select().from(taxCodes).where(eq(taxCodes.companyId, companyId));
  const dims = await db.select().from(financeDimensions).where(eq(financeDimensions.companyId, companyId));
  const priced = lines.map((l, i) => {
    const where = `Line ${i + 1}`;
    const account = accounts.find(a => a.code === l.accountCode);
    if (!account) errors.push(`${where}: account ${l.accountCode} does not exist`);
    else if (!account.isActive) errors.push(`${where}: account ${l.accountCode} is inactive`);
    else if (accounts.some(c => c.parentId === account.id)) errors.push(`${where}: account ${l.accountCode} is a header account; choose a posting account`);
    else if (account.controlKind) errors.push(`${where}: account ${l.accountCode} is a control account`);
    else if (account.accountClass !== 'EXPENSE' && account.accountClass !== 'ASSET') errors.push(`${where}: account ${l.accountCode} is not an expense or asset account`);
    const tax = taxes.find(t => t.code === l.taxCode);
    if (!tax) errors.push(`${where}: tax code ${l.taxCode} does not exist`);
    else if (!tax.isActive || tax.effectiveFrom > orderDate || (tax.effectiveTo !== null && tax.effectiveTo < orderDate)) errors.push(`${where}: tax code ${l.taxCode} is not in force on ${orderDate}`);
    else if (tax.treatment === 'REVERSE_CHARGE') errors.push(`${where}: reverse-charge purchases are not supported yet (default D-47)`);
    else if (compareDecimal(tax.rate, '0', 4) !== 0 && !tax.inputAccountId) errors.push(`${where}: tax code ${l.taxCode} has no input VAT account`);
    const dim = (code: string | undefined, kind: 'COST_CENTER' | 'PROFIT_CENTER') => {
      if (!code) return null;
      const d = dims.find(x => x.code === code && x.kind === kind && x.isActive);
      if (!d) errors.push(`${where}: ${kind === 'COST_CENTER' ? 'cost centre' : 'profit centre'} ${code} does not exist or is inactive`);
      return d?.id ?? null;
    };
    const costCenterId = dim(l.costCenter, 'COST_CENTER');
    const profitCenterId = dim(l.profitCenter, 'PROFIT_CENTER');
    const vatRate = tax?.rate ?? '0';
    const lineType = l.lineType ?? 'GOODS';
    const inspectionRequired = l.inspectionRequired ?? false;
    if (lineType === 'SERVICE' && inspectionRequired) errors.push(`${where}: a service line is confirmed, not inspected; inspection applies to goods only (default D-71)`);
    const { net, vat } = lineAmounts({ quantity: l.quantity, unitPrice: l.unitPrice, vatRate }, scale);
    return { lineNo: i + 1, description: l.description, quantity: l.quantity, uom: l.uom, unitPrice: l.unitPrice, netAmount: net, vatAmount: vat, vatRate, taxCodeId: tax?.id ?? '', accountId: account?.id ?? '', costCenterId, profitCenterId, requisitionLineId: l.requisitionLineId ?? null, lineType, inspectionRequired };
  });
  if (errors.length) throw p2pRefused(errors);
  return { lines: priced, net: sumDecimal(priced.map(l => l.netAmount), scale), vat: sumDecimal(priced.map(l => l.vatAmount), scale) };
}

async function activeSupplier(db: Database, companyId: string, supplierId: string) {
  const [supplier] = await db.select().from(suppliers).where(and(eq(suppliers.id, supplierId), eq(suppliers.companyId, companyId)));
  if (!supplier) throw notFound('Supplier');
  if (supplier.status !== 'ACTIVE') throw p2pRefused([`Supplier ${supplier.code} is ${supplier.status.toLowerCase()}`]);
  return supplier;
}

/**
 * The currency, rate and decimals of an order (T-17f, D-76, D-77): the supplier's currency; in a foreign currency the rate in force
 * on the order date (for the approval amount) and an AP control account kept in that currency are required. A requisition, which
 * is estimated in the base currency, converts only to an order in the base currency.
 */
async function orderMoney(db: Database, companyId: string, supplier: Supplier, input: PoInput) {
  const base = await baseCurrencyOf(db, companyId);
  const currency = supplier.currency.trim();
  if (currency === base.code) return { base, currency, scale: base.scale, rate: '1' };
  if (input.lines.some(l => l.requisitionLineId)) throw p2pRefused([`A requisition is estimated in ${base.code}; it converts only to an order with a supplier invoicing in ${base.code} (default D-84)`]);
  await apAccountFor(db, companyId, currency, base.code, await settingsOf(db, companyId));
  const rate = await rateInForce(db, companyId, currency, input.orderDate, 'ordering');
  return { base, currency, scale: await currencyScaleOf(db, currency), rate };
}

export async function createPurchaseOrder(db: Database, session: Session, companyId: string, input: PoInput, afterInsert?: (tx: Database, po: PurchaseOrder) => Promise<void>) {
  const supplier = await activeSupplier(db, companyId, input.supplierId);
  const m = await orderMoney(db, companyId, supplier, input);
  const priced = await priceLines(db, companyId, input.orderDate, input.lines, m.scale);
  const gross = sumDecimal([priced.net, priced.vat], m.scale);
  return db.transaction(async tx => {
    const number = await allocateNumber(tx, companyId, 'PO', yearOf(input.orderDate));
    const [po] = await tx
      .insert(purchaseOrders)
      .values({
        tenantId: session.tenantId,
        companyId,
        number,
        supplierId: supplier.id,
        currency: m.currency,
        orderDate: input.orderDate,
        netTotal: priced.net,
        vatTotal: priced.vat,
        grossTotal: gross,
        exchangeRate: m.rate,
        baseGrossTotal: m.currency === m.base.code ? gross : convertToBase(gross, m.rate, m.base.scale),
        notes: input.notes ?? '',
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    await tx.insert(purchaseOrderLines).values(priced.lines.map(l => ({ ...l, poId: po!.id, companyId })));
    if (afterInsert) await afterInsert(tx, po!);
    const dto = await poDto(tx, po!);
    await p2pAudit(tx, session, companyId, 'purchase_order', po!.id, 'CREATE', null, dto);
    return dto;
  });
}

export async function updatePurchaseOrder(db: Database, session: Session, companyId: string, id: string, input: PoInput) {
  const supplier = await activeSupplier(db, companyId, input.supplierId);
  const existing = await poLines(db, id);
  const m = await orderMoney(db, companyId, supplier, { ...input, lines: input.lines.map((l, i) => ({ ...l, requisitionLineId: existing[i]?.requisitionLineId ?? undefined })) });
  const priced = await priceLines(db, companyId, input.orderDate, input.lines, m.scale);
  const gross = sumDecimal([priced.net, priced.vat], m.scale);
  return db.transaction(async tx => {
    const before = await getPurchaseOrder(tx, companyId, id, true);
    if (before.status !== 'DRAFT') throw p2pRefused([`${before.number} is ${before.status.toLowerCase()}; only a draft can be edited`]);
    const beforeDto = await poDto(tx, before);
    // An order converted from a requisition keeps each line's link by line number (T-17c, D-58).
    const links = new Map(beforeDto.lines.map(l => [l.lineNo, l.requisitionLineId]));
    await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.poId, id));
    const [po] = await tx
      .update(purchaseOrders)
      .set({
        supplierId: supplier.id,
        currency: m.currency,
        orderDate: input.orderDate,
        notes: input.notes ?? '',
        netTotal: priced.net,
        vatTotal: priced.vat,
        grossTotal: gross,
        exchangeRate: m.rate,
        baseGrossTotal: m.currency === m.base.code ? gross : convertToBase(gross, m.rate, m.base.scale)
      })
      .where(eq(purchaseOrders.id, id))
      .returning();
    await tx.insert(purchaseOrderLines).values(priced.lines.map(l => ({ ...l, requisitionLineId: links.get(l.lineNo) ?? null, poId: id, companyId })));
    const dto = await poDto(tx, po!);
    await p2pAudit(tx, session, companyId, 'purchase_order', id, 'UPDATE', beforeDto, dto);
    return dto;
  });
}

/** Asks for the single approval every purchase order needs (default D-44). */
export async function submitPurchaseOrder(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const po = await getPurchaseOrder(tx, companyId, id, true);
    if (po.status !== 'DRAFT') throw p2pRefused([`${po.number} is ${po.status.toLowerCase()}; only a draft can be submitted`]);
    if (compareDecimal(po.grossTotal, '0') <= 0) throw p2pRefused([`${po.number} has no value to approve`]);
    // Approval limits are in the base currency (D-26); an order in another currency is approved for its base equivalent on the
    // order date (T-17f, D-77).
    const base = await baseCurrencyOf(tx, companyId);
    const amount = approvalAmount(po);
    const foreign = po.currency.trim() !== base.code ? ` (${po.currency.trim()} ${po.grossTotal} at ${po.exchangeRate})` : '';
    const [request] = await tx
      .insert(approvalRequests)
      .values({ tenantId: session.tenantId, companyId, documentType: PO_APPROVAL_TYPE, documentId: po.id, description: `Purchase order ${po.number}${foreign}`, amount, currency: base.code, requestedBy: session.user.id })
      .returning();
    const [after] = await tx.update(purchaseOrders).set({ status: 'SUBMITTED', approvalRequestId: request!.id }).where(eq(purchaseOrders.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'purchase_order', id, 'SUBMIT', { status: po.status }, { status: after!.status, approvalRequestId: request!.id, amount });
    return poDto(tx, after!);
  });
}

/** The amount a purchase order is approved for: its gross in the base currency (T-17f, D-77). */
export const approvalAmount = (po: PurchaseOrder) => po.baseGrossTotal ?? po.grossTotal;

async function openRequest(tx: Database, po: PurchaseOrder) {
  if (po.status !== 'SUBMITTED' || !po.approvalRequestId) throw p2pRefused([`${po.number} is ${po.status.toLowerCase()}; it is not waiting for approval`]);
  const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, po.approvalRequestId)).for('update');
  if (!request || request.status !== 'PENDING') throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
  return request;
}

/** One approval by someone other than the order's creator, within their limit, in the company's base currency (D-44, D-45, D-26). */
export async function decidePurchaseOrder(db: Database, session: Session, companyId: string, id: string, approve: boolean, note: string | undefined) {
  return db.transaction(async tx => {
    const po = await getPurchaseOrder(tx, companyId, id, true);
    const request = await openRequest(tx, po);
    const base = await baseCurrencyOf(tx, companyId);
    if (request.currency.trim() !== base.code) throw new AppError(422, 'approval_currency_unsupported', `Approval limits are in ${base.code}; this order is in ${request.currency}`);
    if (compareDecimal(request.amount, approvalAmount(po)) !== 0) throw p2pRefused([`The approval request of ${po.number} is for ${request.amount}, but the order is for ${approvalAmount(po)} ${base.code}`]);
    const decision = decideApproval(session.principal!, { id: request.id, companyId, type: PO_APPROVAL_TYPE, amount: approvalAmount(po), createdBy: po.createdBy });
    if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), decision.message);
    await tx
      .update(approvalRequests)
      .set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null })
      .where(eq(approvalRequests.id, request.id));
    const [after] = await tx
      .update(purchaseOrders)
      .set(approve ? { status: 'APPROVED', approvedBy: session.user.id, approvedByLabel: session.actorLabel } : { status: 'DRAFT', approvalRequestId: null })
      .where(eq(purchaseOrders.id, id))
      .returning();
    await p2pAudit(tx, session, companyId, 'approval_request', request.id, approve ? 'APPROVE' : 'REJECT', { status: 'PENDING' }, { status: approve ? 'APPROVED' : 'REJECTED', decisionNote: note ?? null });
    await p2pAudit(tx, session, companyId, 'purchase_order', id, approve ? 'APPROVE' : 'REJECT', { status: po.status }, { status: after!.status, note: note ?? null });
    return poDto(tx, after!);
  });
}

/** Issue gate (D-44): an APPROVED request for exactly this order's gross, decided by someone other than its creator. */
export async function issuePurchaseOrder(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const po = await getPurchaseOrder(tx, companyId, id, true);
    if (po.status !== 'APPROVED' || !po.approvalRequestId) throw p2pRefused([`${po.number} is ${po.status.toLowerCase()}; only an approved order can be issued`]);
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, po.approvalRequestId));
    if (!request || request.status !== 'APPROVED' || request.documentType !== PO_APPROVAL_TYPE || request.documentId !== po.id || compareDecimal(request.amount, approvalAmount(po)) !== 0 || request.decidedBy === po.createdBy) {
      throw p2pRefused([`${po.number} has no valid approval for ${approvalAmount(po)}`]);
    }
    const [after] = await tx.update(purchaseOrders).set({ status: 'ISSUED', issuedAt: new Date() }).where(eq(purchaseOrders.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'purchase_order', id, 'ISSUE', { status: po.status }, { status: after!.status });
    return poDto(tx, after!);
  });
}

/** Cancels an order that nothing has been received against; an open approval request is cancelled with it. */
export async function cancelPurchaseOrder(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const po = await getPurchaseOrder(tx, companyId, id, true);
    if (po.status === 'CANCELLED' || po.status === 'CLOSED') throw p2pRefused([`${po.number} is already ${po.status.toLowerCase()}`]);
    const lines = await poLines(tx, id, true);
    if (lines.some(l => compareDecimal(l.receivedQty, '0', 3) > 0)) throw p2pRefused([`${po.number} has goods received against it and cannot be cancelled`]);
    if (po.approvalRequestId) {
      await tx.update(approvalRequests).set({ status: 'CANCELLED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: reason }).where(and(eq(approvalRequests.id, po.approvalRequestId), eq(approvalRequests.status, 'PENDING')));
    }
    const [after] = await tx.update(purchaseOrders).set({ status: 'CANCELLED' }).where(eq(purchaseOrders.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'purchase_order', id, 'CANCEL', { status: po.status }, { status: after!.status, reason });
    return poDto(tx, after!, lines);
  });
}

/**
 * Closes an issued order (D-73, D-74): what was never received is short-closed. Refused while anything received is not yet
 * invoiced (GR/IR not cleared) or a draft receipt, invoice, return or note is open against it. Closing is final: no document
 * posts, reverses or is created against a closed order afterwards.
 */
export async function closePurchaseOrder(db: Database, session: Session, companyId: string, id: string, reason: string) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const po = await getPurchaseOrder(tx, companyId, id, true);
    if (po.status !== 'ISSUED') throw p2pRefused([`${po.number} is ${po.status.toLowerCase()}; only an issued order can be closed`]);
    const lines = await poLines(tx, id, true);
    const errors = closeBlockers(lines, await currencyScaleOf(tx, po.currency.trim()));
    // T-17f (D-79): GR/IR is kept in the base currency; its base value must be cleared too.
    for (const l of lines) {
      if (errors.length === 0 && compareDecimal(l.receivedBase, l.clearedBase, base.scale) !== 0) errors.push(`Line ${l.lineNo}: ${subtractDecimal(l.receivedBase, l.clearedBase, base.scale)} ${base.code} is still on GR/IR`);
    }
    const drafts = await Promise.all([
      tx.select({ number: goodsReceipts.number }).from(goodsReceipts).where(and(eq(goodsReceipts.poId, id), eq(goodsReceipts.status, 'DRAFT'))),
      tx.select({ number: supplierInvoices.number }).from(supplierInvoices).where(and(eq(supplierInvoices.poId, id), eq(supplierInvoices.status, 'DRAFT'))),
      tx.select({ number: purchaseReturns.number }).from(purchaseReturns).where(and(eq(purchaseReturns.poId, id), eq(purchaseReturns.status, 'DRAFT'))),
      tx.select({ number: supplierCreditNotes.number }).from(supplierCreditNotes).where(and(eq(supplierCreditNotes.poId, id), eq(supplierCreditNotes.status, 'DRAFT')))
    ]);
    const open = drafts.flat().map(d => d.number);
    if (open.length) errors.push(`Draft documents are open against ${po.number} (${open.join(', ')}); post or cancel them first`);
    if (errors.length) throw p2pRefused(errors);
    const [after] = await tx
      .update(purchaseOrders)
      .set({ status: 'CLOSED', closedBy: session.user.id, closedByLabel: session.actorLabel, closedAt: new Date(), closeReason: reason })
      .where(eq(purchaseOrders.id, id))
      .returning();
    const shortClosed = lines.filter(l => compareDecimal(shortClosedQty(l), '0', 3) > 0).map(l => ({ lineNo: l.lineNo, quantity: shortClosedQty(l) }));
    await p2pAudit(tx, session, companyId, 'purchase_order', id, 'CLOSE', { status: po.status }, { status: 'CLOSED', reason, shortClosed });
    return poDto(tx, after!, lines);
  });
}

export async function listPurchaseOrders(db: Database, companyId: string, status?: PurchaseOrder['status']) {
  const rows = await db
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.companyId, companyId), status ? eq(purchaseOrders.status, status) : undefined))
    .orderBy(desc(purchaseOrders.createdAt))
    .limit(200);
  return Promise.all(rows.map(po => poDto(db, po)));
}

/** Refuses any document work against a closed order (D-74): closing is final. */
export async function assertOrderOpen(db: Database, companyId: string, poId: string) {
  const po = await getPurchaseOrder(db, companyId, poId);
  if (po.status === 'CLOSED') throw p2pRefused([`${po.number} is closed; no receipt, invoice, return or note is created, posted or reversed against a closed order (default D-74)`]);
  return po;
}

export const assertNotCreator = (session: Session, createdBy: string, message: string) => {
  if (session.user.id === createdBy) throw sodRefused(message);
};
