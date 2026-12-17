import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  normalizeDecimal,
  INVOICE_RULE,
  RECEIPT_RULE,
  inspectionErrors,
  addDecimal,
  checkPostingPeriod,
  compareDecimal,
  convertToBase,
  foreignInvoicePostingLines,
  proportionalBase,
  currentPostingPeriod,
  decideApproval,
  dueDate,
  invoicePostingLines,
  lineAmounts,
  matchInvoice,
  multiplyAndRound,
  postingDateFor,
  receiptPostingLines,
  subtractDecimal,
  sumDecimal,
  type MatchResult
} from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import {
  apOpenItems,
  approvalRequests,
  financeDimensions,
  financeSettings,
  glAccounts,
  goodsReceiptLines,
  goodsReceipts,
  journalEntries,
  journalLines,
  postingEvents,
  purchaseOrderLines,
  purchaseReturns,
  supplierCreditNotes,
  supplierInvoiceLines,
  supplierInvoices,
  suppliers,
  taxCodes
} from '../db/schema.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import { getJournal, loadPeriods, postReversal, postSystemJournal } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { apAccountFor, baseCurrencyOf, currencyScaleOf, findPostingEvent, p2pAudit, p2pRefused, pgCode, rateInForce, recordPostingEvent, settingsOf, sodRefused, today, yearOf } from './common.ts';
import { assertOrderOpen, getPurchaseOrder, poLines } from './purchasing.ts';
import { apSettledBase } from '../db/settledBase.ts';

// Goods receipts, supplier invoices and the AP sub-ledger (plan T-17a, defaults D-40, D-42, D-43, D-45, D-47 to D-53), posted
// through the first slice of the posting layer (plan T-26): a document event posts exactly once, under a named rule, and the
// journal it produced is recorded in posting_events in the same transaction.

export const OVERRIDE_APPROVAL_TYPE = 'supplier_invoice_override';

type Receipt = typeof goodsReceipts.$inferSelect;
type Invoice = typeof supplierInvoices.$inferSelect;
type PoLine = typeof purchaseOrderLines.$inferSelect;

const QTY = 3;

export async function dimensionCodes(db: Database, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = wanted.length ? await db.select({ id: financeDimensions.id, code: financeDimensions.code }).from(financeDimensions).where(inArray(financeDimensions.id, wanted)) : [];
  return (id: string | null) => (id ? rows.find(r => r.id === id)?.code : undefined);
}

export async function accountCodes(db: Database, companyId: string) {
  const rows = await db.select({ id: glAccounts.id, code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.companyId, companyId));
  return (id: string) => rows.find(r => r.id === id)!.code;
}

/** The period a P2P document posts to: the one containing its date, which must be open (default D-53). */
export async function openPeriodFor(db: Database, companyId: string, date: string) {
  const period = (await loadPeriods(db, companyId)).find(p => date >= p.startsOn && date <= p.endsOn);
  const errors = checkPostingPeriod(date, period);
  if (errors.length || !period) throw p2pRefused(errors);
  return period;
}

/** Reversals post in the earliest open period, on today's date when it falls inside it (as journal reversals do). */
export async function reversalPeriod(db: Database, companyId: string) {
  const period = currentPostingPeriod(await loadPeriods(db, companyId));
  if (!period) throw p2pRefused(['There is no open fiscal period to post the reversal to']);
  return { period, date: postingDateFor(period, today()) };
}

// ---------- goods receipts ----------

export interface ReceiptInput {
  poId: string;
  receiptDate: string;
  deliveryNote?: string | undefined;
  lines: { poLineId: string; quantityAccepted: string; quantityRejected?: string | undefined }[];
}

async function receiptDto(db: Database, r: Receipt) {
  const lines = await db.select().from(goodsReceiptLines).where(eq(goodsReceiptLines.receiptId, r.id)).orderBy(asc(goodsReceiptLines.lineNo));
  const po = await getPurchaseOrder(db, r.companyId, r.poId);
  const pl = await poLines(db, r.poId);
  return {
    id: r.id,
    number: r.number,
    poId: r.poId,
    poNumber: po.number,
    currency: po.currency.trim(),
    exchangeRate: r.exchangeRate,
    receiptDate: r.receiptDate,
    deliveryNote: r.deliveryNote,
    status: r.status,
    journalId: r.journalId,
    reversalJournalId: r.reversalJournalId,
    createdByLabel: r.createdByLabel,
    postedByLabel: r.postedByLabel,
    lines: lines.map(l => {
      const p = pl.find(x => x.id === l.poLineId);
      return {
        id: l.id,
        lineNo: l.lineNo,
        poLineId: l.poLineId,
        poLineNo: p?.lineNo ?? 0,
        description: p?.description ?? '',
        lineType: p?.lineType ?? 'GOODS',
        quantityAccepted: l.quantityAccepted,
        quantityRejected: l.quantityRejected,
        value: l.value,
        baseValue: l.baseValue,
        inspection: l.inspection,
        inspectionNote: l.inspectionNote,
        inspectedByLabel: l.inspectedByLabel,
        inspectedAt: l.inspectedAt?.toISOString() ?? null
      };
    })
  };
}

export async function getReceipt(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(goodsReceipts).where(and(eq(goodsReceipts.id, id), eq(goodsReceipts.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Goods receipt');
  return row;
}

export async function createReceipt(db: Database, session: Session, companyId: string, input: ReceiptInput) {
  const po = await getPurchaseOrder(db, companyId, input.poId);
  if (po.status !== 'ISSUED') throw p2pRefused([`${po.number} is ${po.status.toLowerCase()}; goods are received only against an issued order`]);
  const lines = await poLines(db, po.id);
  const errors: string[] = [];
  input.lines.forEach((l, i) => {
    const p = lines.find(x => x.id === l.poLineId);
    if (!p) errors.push(`Line ${i + 1}: the purchase order line is not on ${po.number}`);
    else if (p.lineType === 'SERVICE' && compareDecimal(l.quantityRejected ?? '0', '0', QTY) !== 0) errors.push(`Line ${i + 1}: a service is confirmed or not; a service confirmation has no rejected quantity (default D-69)`);
    if (compareDecimal(l.quantityAccepted, '0', QTY) <= 0 && compareDecimal(l.quantityRejected ?? '0', '0', QTY) <= 0) errors.push(`Line ${i + 1}: enter an accepted or rejected quantity`);
  });
  if (new Set(input.lines.map(l => l.poLineId)).size !== input.lines.length) errors.push('Each purchase order line may appear once in a receipt');
  if (errors.length) throw p2pRefused(errors);
  return db.transaction(async tx => {
    const number = await allocateNumber(tx, companyId, 'GRN', yearOf(input.receiptDate));
    const [r] = await tx
      .insert(goodsReceipts)
      .values({ tenantId: session.tenantId, companyId, number, poId: po.id, receiptDate: input.receiptDate, deliveryNote: input.deliveryNote ?? '', createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    await tx.insert(goodsReceiptLines).values(
      input.lines.map((l, i) => ({
        receiptId: r!.id,
        companyId,
        lineNo: i + 1,
        poLineId: l.poLineId,
        quantityAccepted: l.quantityAccepted,
        quantityRejected: l.quantityRejected ?? '0',
        inspection: lines.find(p => p.id === l.poLineId)!.inspectionRequired ? ('PENDING' as const) : ('NOT_REQUIRED' as const)
      }))
    );
    const dto = await receiptDto(tx, r!);
    await p2pAudit(tx, session, companyId, 'goods_receipt', r!.id, 'CREATE', null, dto);
    return dto;
  });
}

/**
 * Posts a goods receipt (rule P2P-GRN-1, default D-40): Dr each PO line's account, Cr GR/IR, at the PO price. Exactly once: the
 * receipt row is locked, an existing posting event returns the receipt as it is, and the unique index on posting_events is the
 * backstop. The receiver must not be the order's creator (D-45); no line may be received beyond its ordered quantity.
 */
export async function postReceipt(db: Database, session: Session, companyId: string, id: string) {
  const settings = await settingsOf(db, companyId);
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const receipt = await getReceipt(tx, companyId, id, true);
    if (await findPostingEvent(tx, companyId, 'goods_receipt', id, 'GOODS_RECEIPT_POSTED')) return receiptDto(tx, receipt);
    if (receipt.status !== 'DRAFT') throw p2pRefused([`${receipt.number} is ${receipt.status.toLowerCase()}`]);
    const po = await getPurchaseOrder(tx, companyId, receipt.poId, true);
    if (session.user.id === po.createdBy) throw sodRefused(`You created ${po.number}; someone else must record the goods received against it (segregation of duties)`);
    if (po.status !== 'ISSUED') throw p2pRefused([`${po.number} is ${po.status.toLowerCase()}; goods are received only against an issued order`]);
    const period = await openPeriodFor(tx, companyId, receipt.receiptDate);
    // T-17f (D-79): an order in a foreign currency is received at the rate in force on the receipt date; GR/IR is kept in base.
    const currency = po.currency.trim();
    const foreign = currency !== base.code;
    const ds = foreign ? await currencyScaleOf(tx, currency) : base.scale;
    const rate = foreign ? await rateInForce(tx, companyId, currency, receipt.receiptDate, 'posting the receipt') : '1';
    const pl = await poLines(tx, po.id, true);
    const lines = await tx.select().from(goodsReceiptLines).where(eq(goodsReceiptLines.receiptId, id)).orderBy(asc(goodsReceiptLines.lineNo));
    const pending = lines.filter(l => l.inspection === 'PENDING').map(l => l.lineNo);
    if (pending.length) throw p2pRefused([`${receipt.number} has lines pending inspection (${pending.join(', ')}); inspect them before posting (default D-71)`]);
    const dim = await dimensionCodes(tx, pl.flatMap(l => [l.costCenterId, l.profitCenterId]));
    const code = await accountCodes(tx, companyId);
    const errors: string[] = [];
    const valued = lines.map(l => {
      const p = pl.find(x => x.id === l.poLineId)!;
      const open = subtractDecimal(p.quantity, p.receivedQty, QTY);
      if (compareDecimal(l.quantityAccepted, open, QTY) > 0) errors.push(`Line ${l.lineNo}: ${l.quantityAccepted} accepted is more than the ${open} still open on PO line ${p.lineNo}`);
      const value = multiplyAndRound(l.quantityAccepted, p.unitPrice, ds);
      return { line: l, po: p, value, baseValue: foreign ? convertToBase(value, rate, base.scale) : value };
    });
    if (errors.length) throw p2pRefused(errors);
    const postingLines = receiptPostingLines(
      valued.map(v => ({ accountCode: code(v.po.accountId), value: v.baseValue, description: `${receipt.number} ${v.po.description}${foreign ? ` (${currency} ${v.value} at ${rate})` : ''}`, costCenter: dim(v.po.costCenterId), profitCenter: dim(v.po.profitCenterId) })),
      settings.grirAccountCode,
      receipt.number,
      base.scale
    );
    const total = sumDecimal(valued.map(v => v.value), ds);
    if (compareDecimal(total, '0', ds) === 0 || compareDecimal(sumDecimal(valued.map(v => v.baseValue), base.scale), '0', base.scale) === 0) throw p2pRefused([`${receipt.number} has no accepted value to post`]);
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'GOODS_RECEIPT', date: receipt.receiptDate, period, reference: receipt.number, narration: `Goods received against ${po.number}` },
      postingLines,
      'POST',
      { source: 'goods_receipt', number: receipt.number, rule: RECEIPT_RULE }
    );
    for (const v of valued) {
      await tx.update(goodsReceiptLines).set({ value: v.value, baseValue: v.baseValue }).where(eq(goodsReceiptLines.id, v.line.id));
      await tx
        .update(purchaseOrderLines)
        .set({ receivedQty: addDecimal(v.po.receivedQty, v.line.quantityAccepted, QTY), receivedValue: addDecimal(v.po.receivedValue, v.value, ds), receivedBase: addDecimal(v.po.receivedBase, v.baseValue, base.scale) })
        .where(eq(purchaseOrderLines.id, v.po.id));
    }
    const [after] = await tx
      .update(goodsReceipts)
      .set({ status: 'POSTED', exchangeRate: rate, journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(goodsReceipts.id, id))
      .returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: 'goods_receipt', sourceId: id, eventType: 'GOODS_RECEIPT_POSTED', ruleId: RECEIPT_RULE, journalId: journal.id });
    await p2pAudit(tx, session, companyId, 'goods_receipt', id, 'POST', { status: receipt.status }, { status: 'POSTED', journal: journal.number, value: total, currency, rate });
    return receiptDto(tx, after!);
  });
}

export interface InspectionInput {
  lines: { lineId: string; quantityAccepted: string; quantityRejected: string; note?: string | undefined }[];
}

/**
 * Records the inspection of a draft receipt's pending lines (D-71, D-72): each splits its delivered quantity into accepted and
 * rejected, without changing it. Only the accepted part posts. The inspector must not be the person who recorded the receipt.
 */
export async function inspectReceipt(db: Database, session: Session, companyId: string, id: string, input: InspectionInput) {
  return db.transaction(async tx => {
    const receipt = await getReceipt(tx, companyId, id, true);
    if (receipt.status !== 'DRAFT') throw p2pRefused([`${receipt.number} is ${receipt.status.toLowerCase()}; only a draft receipt is inspected`]);
    if (session.user.id === receipt.createdBy) throw sodRefused(`You recorded ${receipt.number}; someone else must inspect it (segregation of duties, default D-72)`);
    await assertOrderOpen(tx, companyId, receipt.poId);
    const lines = await tx.select().from(goodsReceiptLines).where(eq(goodsReceiptLines.receiptId, id)).orderBy(asc(goodsReceiptLines.lineNo));
    const errors: string[] = [];
    if (new Set(input.lines.map(l => l.lineId)).size !== input.lines.length) errors.push('Each receipt line may appear once in an inspection');
    for (const [i, l] of input.lines.entries()) {
      const line = lines.find(x => x.id === l.lineId);
      const where = `Line ${line?.lineNo ?? i + 1}`;
      if (!line) errors.push(`${where}: the line is not on ${receipt.number}`);
      else if (line.inspection !== 'PENDING') errors.push(`${where}: ${line.inspection === 'INSPECTED' ? 'has already been inspected' : 'does not need inspection'}`);
      else errors.push(...inspectionErrors({ accepted: line.quantityAccepted, rejected: line.quantityRejected }, { accepted: l.quantityAccepted, rejected: l.quantityRejected }, where));
    }
    if (!input.lines.length) errors.push('Choose at least one line to inspect');
    if (errors.length) throw p2pRefused(errors);
    const at = new Date();
    const before = lines.map(l => ({ lineNo: l.lineNo, accepted: l.quantityAccepted, rejected: l.quantityRejected }));
    for (const l of input.lines) {
      await tx
        .update(goodsReceiptLines)
        .set({ quantityAccepted: l.quantityAccepted, quantityRejected: l.quantityRejected, inspection: 'INSPECTED', inspectionNote: l.note ?? '', inspectedBy: session.user.id, inspectedByLabel: session.actorLabel, inspectedAt: at })
        .where(eq(goodsReceiptLines.id, l.lineId));
    }
    const dto = await receiptDto(tx, receipt);
    await p2pAudit(tx, session, companyId, 'goods_receipt', id, 'INSPECT', { lines: before }, { lines: dto.lines.map(l => ({ lineNo: l.lineNo, accepted: l.quantityAccepted, rejected: l.quantityRejected, inspection: l.inspection })) });
    return dto;
  });
}

/** Reverses a posted receipt with an equal and opposite journal; refused once any of its quantity has been invoiced. */
export async function reverseReceipt(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const receipt = await getReceipt(tx, companyId, id, true);
    if (receipt.status !== 'POSTED' || !receipt.journalId) throw p2pRefused([`${receipt.number} is ${receipt.status.toLowerCase()}; only a posted receipt can be reversed`]);
    await assertOrderOpen(tx, companyId, receipt.poId);
    const [posted] = await tx.select({ number: purchaseReturns.number }).from(purchaseReturns).where(and(eq(purchaseReturns.receiptId, id), eq(purchaseReturns.status, 'POSTED'))).limit(1);
    if (posted) throw p2pRefused([`${receipt.number} has a posted return (${posted.number}); reverse the return first`]);
    const pl = await poLines(tx, receipt.poId, true);
    const lines = await tx.select().from(goodsReceiptLines).where(eq(goodsReceiptLines.receiptId, id));
    const errors: string[] = [];
    for (const l of lines) {
      const p = pl.find(x => x.id === l.poLineId)!;
      if (compareDecimal(subtractDecimal(p.receivedQty, l.quantityAccepted, QTY), p.invoicedQty, QTY) < 0) errors.push(`PO line ${p.lineNo} has been invoiced; reverse the supplier invoice first`);
    }
    if (errors.length) throw p2pRefused(errors);
    const { period, date } = await reversalPeriod(tx, companyId);
    const original = await getJournal(tx, companyId, receipt.journalId);
    const reversal = await postReversal(tx, session, companyId, original, period, date, reason);
    for (const l of lines) {
      const p = pl.find(x => x.id === l.poLineId)!;
      await tx
        .update(purchaseOrderLines)
        .set({ receivedQty: subtractDecimal(p.receivedQty, l.quantityAccepted, QTY), receivedValue: subtractDecimal(p.receivedValue, l.value, 3), receivedBase: subtractDecimal(p.receivedBase, l.baseValue, 3) })
        .where(eq(purchaseOrderLines.id, p.id));
      p.receivedQty = subtractDecimal(p.receivedQty, l.quantityAccepted, QTY);
      p.receivedValue = subtractDecimal(p.receivedValue, l.value, 3);
      p.receivedBase = subtractDecimal(p.receivedBase, l.baseValue, 3);
    }
    const [after] = await tx.update(goodsReceipts).set({ status: 'REVERSED', reversalJournalId: reversal.id }).where(eq(goodsReceipts.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: 'goods_receipt', sourceId: id, eventType: 'GOODS_RECEIPT_REVERSED', ruleId: RECEIPT_RULE, journalId: reversal.id });
    await p2pAudit(tx, session, companyId, 'goods_receipt', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', journal: reversal.number, reason });
    return receiptDto(tx, after!);
  });
}

/** Cancels a draft receipt (T-17e): a delivery keyed wrongly, or one that will not post, no longer blocks closing the order. */
export async function cancelReceipt(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const receipt = await getReceipt(tx, companyId, id, true);
    if (receipt.status !== 'DRAFT') throw p2pRefused([`${receipt.number} is ${receipt.status.toLowerCase()}; only a draft can be cancelled (reverse a posted receipt)`]);
    const [after] = await tx.update(goodsReceipts).set({ status: 'CANCELLED' }).where(eq(goodsReceipts.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'goods_receipt', id, 'CANCEL', { status: receipt.status }, { status: 'CANCELLED', reason });
    return receiptDto(tx, after!);
  });
}

export async function listReceipts(db: Database, companyId: string, poId?: string) {
  const rows = await db
    .select()
    .from(goodsReceipts)
    .where(and(eq(goodsReceipts.companyId, companyId), poId ? eq(goodsReceipts.poId, poId) : undefined))
    .orderBy(desc(goodsReceipts.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => receiptDto(db, r)));
}

export const getReceiptDto = async (db: Database, companyId: string, id: string) => receiptDto(db, await getReceipt(db, companyId, id));

// ---------- supplier invoices ----------

export interface InvoiceInput {
  poId: string;
  supplierInvoiceNo: string;
  invoiceDate: string;
  postingDate?: string | undefined;
  statedNet: string;
  statedVat: string;
  statedGross: string;
  lines: { poLineId: string; quantity: string; unitPrice: string; taxCode?: string | undefined }[];
}

async function invoiceDto(db: Database, inv: Invoice) {
  const lines = await db.select().from(supplierInvoiceLines).where(eq(supplierInvoiceLines.invoiceId, inv.id)).orderBy(asc(supplierInvoiceLines.lineNo));
  const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, inv.supplierId));
  const po = await getPurchaseOrder(db, inv.companyId, inv.poId);
  const taxIds = [...new Set(lines.map(l => l.taxCodeId))];
  const taxes = taxIds.length ? await db.select({ id: taxCodes.id, code: taxCodes.code }).from(taxCodes).where(inArray(taxCodes.id, taxIds)) : [];
  let overrideStatus: string | null = null;
  if (inv.overrideRequestId) overrideStatus = (await db.select({ status: approvalRequests.status }).from(approvalRequests).where(eq(approvalRequests.id, inv.overrideRequestId)))[0]?.status ?? null;
  return {
    id: inv.id,
    number: inv.number,
    supplierId: inv.supplierId,
    supplierName: supplier?.name ?? '',
    poId: inv.poId,
    poNumber: po.number,
    supplierInvoiceNo: inv.supplierInvoiceNo,
    invoiceDate: inv.invoiceDate,
    postingDate: inv.postingDate,
    dueDate: inv.dueDate,
    currency: inv.currency.trim(),
    statedNet: inv.statedNet,
    statedVat: inv.statedVat,
    statedGross: inv.statedGross,
    exchangeRate: inv.exchangeRate,
    baseGross: inv.baseGross ?? inv.statedGross,
    status: inv.status,
    onHold: inv.onHold,
    matchOutcome: inv.matchOutcome,
    overrideRequestId: inv.overrideRequestId,
    overrideStatus,
    journalId: inv.journalId,
    reversalJournalId: inv.reversalJournalId,
    createdByLabel: inv.createdByLabel,
    postedByLabel: inv.postedByLabel,
    lines: lines.map(l => ({
      id: l.id,
      lineNo: l.lineNo,
      poLineId: l.poLineId,
      description: l.description,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      taxCode: taxes.find(t => t.id === l.taxCodeId)?.code ?? '',
      vatRate: l.vatRate,
      netAmount: l.netAmount,
      vatAmount: l.vatAmount,
      clearing: l.clearing,
      clearingBase: l.clearingBase
    }))
  };
}

export async function getInvoice(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(supplierInvoices).where(and(eq(supplierInvoices.id, id), eq(supplierInvoices.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Supplier invoice');
  return row;
}

export async function createInvoice(db: Database, session: Session, companyId: string, input: InvoiceInput) {
  const base = await baseCurrencyOf(db, companyId);
  const po = await getPurchaseOrder(db, companyId, input.poId);
  await assertOrderOpen(db, companyId, input.poId);
  if (po.status !== 'ISSUED') throw p2pRefused([`${po.number} is ${po.status.toLowerCase()}; invoices are matched only to an issued order (no invoices without an order, default D-43)`]);
  const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, po.supplierId));
  if (!supplier || supplier.status === 'BLOCKED') throw p2pRefused([`Supplier ${supplier?.code ?? ''} is blocked`]);
  const pl = await poLines(db, po.id);
  const taxes = await db.select().from(taxCodes).where(eq(taxCodes.companyId, companyId));
  const date = input.postingDate ?? input.invoiceDate;
  // T-17f (D-78): an invoice is in its order's currency, at the rate in force on its posting date, fixed when it is entered.
  const currency = po.currency.trim();
  const foreign = currency !== base.code;
  const ds = foreign ? await currencyScaleOf(db, currency) : base.scale;
  const rate = foreign ? await rateInForce(db, companyId, currency, date, 'entering the invoice') : '1';
  const errors: string[] = [];
  const lines = input.lines.map((l, i) => {
    const where = `Line ${i + 1}`;
    const p = pl.find(x => x.id === l.poLineId);
    if (!p) errors.push(`${where}: the purchase order line is not on ${po.number}`);
    const tax = l.taxCode ? taxes.find(t => t.code === l.taxCode) : taxes.find(t => t.id === p?.taxCodeId);
    if (!tax) errors.push(`${where}: tax code ${l.taxCode ?? ''} does not exist`);
    else if (!tax.isActive || tax.effectiveFrom > input.invoiceDate || (tax.effectiveTo !== null && tax.effectiveTo < input.invoiceDate)) errors.push(`${where}: tax code ${tax.code} is not in force on ${input.invoiceDate}`);
    else if (tax.treatment === 'REVERSE_CHARGE') errors.push(`${where}: reverse-charge invoices are not supported yet (default D-47)`);
    const vatRate = tax?.rate ?? '0';
    const amounts = lineAmounts({ quantity: l.quantity, unitPrice: l.unitPrice, vatRate }, ds);
    return { lineNo: i + 1, poLineId: l.poLineId, description: p?.description ?? '', quantity: l.quantity, unitPrice: l.unitPrice, taxCodeId: tax?.id ?? '', vatRate, netAmount: amounts.net, vatAmount: amounts.vat };
  });
  if (new Set(input.lines.map(l => l.poLineId)).size !== input.lines.length) errors.push('Each purchase order line may appear once in an invoice');
  const tooPrecise = [['net', input.statedNet], ['VAT', input.statedVat], ['gross', input.statedGross]].filter(([, value]) => value!.includes('.') && value!.split('.')[1]!.replace(/0+$/, '').length > ds);
  for (const [label] of tooPrecise) errors.push(`The ${label} has more than ${ds} decimals; ${currency} amounts have at most ${ds}`);
  if (tooPrecise.length === 0 && compareDecimal(addDecimal(input.statedNet, input.statedVat, ds), input.statedGross, ds) !== 0) errors.push(`The invoice does not add up: net ${input.statedNet} + VAT ${input.statedVat} is not the gross ${input.statedGross}`);
  if (errors.length) throw p2pRefused(errors);
  try {
    return await db.transaction(async tx => {
      const number = await allocateNumber(tx, companyId, 'PINV', yearOf(input.invoiceDate));
      const [inv] = await tx
        .insert(supplierInvoices)
        .values({
          tenantId: session.tenantId,
          companyId,
          number,
          supplierId: po.supplierId,
          poId: po.id,
          supplierInvoiceNo: input.supplierInvoiceNo,
          invoiceDate: input.invoiceDate,
          postingDate: date,
          currency,
          statedNet: input.statedNet,
          statedVat: input.statedVat,
          statedGross: input.statedGross,
          exchangeRate: rate,
          baseGross: foreign ? convertToBase(input.statedGross, rate, base.scale) : input.statedGross,
          createdBy: session.user.id,
          createdByLabel: session.actorLabel
        })
        .returning();
      await tx.insert(supplierInvoiceLines).values(lines.map(l => ({ ...l, invoiceId: inv!.id, companyId })));
      const dto = await invoiceDto(tx, inv!);
      await p2pAudit(tx, session, companyId, 'supplier_invoice', inv!.id, 'CREATE', null, dto);
      return dto;
    });
  } catch (error) {
    if (pgCode(error) === '23505') throw conflict('duplicate_supplier_invoice', `Invoice ${input.supplierInvoiceNo} of this supplier has already been entered (default D-49)`);
    throw error;
  }
}

/** The three-way match of a draft invoice against the current state of its order (dry run; nothing changes). */
async function runMatch(db: Database, companyId: string, inv: Invoice, pl: PoLine[]): Promise<MatchResult> {
  const settings = await settingsOf(db, companyId);
  const scale = await currencyScaleOf(db, inv.currency.trim());
  const lines = await db.select().from(supplierInvoiceLines).where(eq(supplierInvoiceLines.invoiceId, inv.id)).orderBy(asc(supplierInvoiceLines.lineNo));
  return matchInvoice({
    lines: lines.map(l => {
      const p = pl.find(x => x.id === l.poLineId)!;
      return { lineNo: l.lineNo, quantity: l.quantity, unitPrice: l.unitPrice, vatRate: l.vatRate, po: { unitPrice: p.unitPrice, acceptedQty: p.receivedQty, invoicedQty: p.invoicedQty } };
    }),
    stated: { net: inv.statedNet, vat: inv.statedVat, gross: inv.statedGross },
    tolerances: settings.tolerances,
    scale
  });
}

export async function matchDraftInvoice(db: Database, companyId: string, id: string) {
  const inv = await getInvoice(db, companyId, id);
  if (inv.status !== 'DRAFT') return { outcome: inv.matchOutcome ?? 'MATCHED', ...(inv.matchResult as Omit<MatchResult, 'outcome'>) } as MatchResult;
  return runMatch(db, companyId, inv, await poLines(db, inv.poId));
}

/** An override is approved for the invoice's gross in the base currency, at its fixed rate (T-17f, D-78; limits are in base, D-26). */
const overrideAmount = (inv: Invoice) => inv.baseGross ?? inv.statedGross;

/** Asks for an override of a match exception: one approval by someone other than the invoice's creator (D-42, D-45). */
export async function submitOverride(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const inv = await getInvoice(tx, companyId, id, true);
    if (inv.status !== 'DRAFT') throw p2pRefused([`${inv.number} is ${inv.status.toLowerCase()}`]);
    await assertOrderOpen(tx, companyId, inv.poId);
    const match = await runMatch(tx, companyId, inv, await poLines(tx, inv.poId));
    if (match.errors.length) throw p2pRefused(match.errors);
    if (match.outcome !== 'EXCEPTION') throw p2pRefused([`${inv.number} matches; it needs no override`]);
    if (inv.overrideRequestId) {
      const [existing] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, inv.overrideRequestId));
      if (existing && existing.status !== 'REJECTED' && existing.status !== 'CANCELLED') throw conflict('approval_already_pending', `${inv.number} already has an override request`);
    }
    const [request] = await tx
      .insert(approvalRequests)
      .values({ tenantId: session.tenantId, companyId, documentType: OVERRIDE_APPROVAL_TYPE, documentId: inv.id, description: `Override of ${inv.number}: ${reason}. ${match.exceptions.join('; ')}`.slice(0, 500), amount: overrideAmount(inv), currency: (await baseCurrencyOf(tx, companyId)).code, requestedBy: session.user.id })
      .returning();
    const [after] = await tx.update(supplierInvoices).set({ overrideRequestId: request!.id }).where(eq(supplierInvoices.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'supplier_invoice', id, 'REQUEST_OVERRIDE', null, { approvalRequestId: request!.id, reason, exceptions: match.exceptions });
    return invoiceDto(tx, after!);
  });
}

export async function decideOverride(db: Database, session: Session, companyId: string, id: string, approve: boolean, note: string | undefined) {
  return db.transaction(async tx => {
    const inv = await getInvoice(tx, companyId, id, true);
    if (inv.status !== 'DRAFT' || !inv.overrideRequestId) throw p2pRefused([`${inv.number} has no override request waiting`]);
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, inv.overrideRequestId)).for('update');
    if (!request || request.status !== 'PENDING') throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
    const base = await baseCurrencyOf(tx, companyId);
    if (request.currency.trim() !== base.code) throw new AppError(422, 'approval_currency_unsupported', `Approval limits are in ${base.code}`);
    const decision = decideApproval(session.principal!, { id: request.id, companyId, type: OVERRIDE_APPROVAL_TYPE, amount: overrideAmount(inv), createdBy: inv.createdBy });
    if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), decision.message);
    await tx.update(approvalRequests).set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null }).where(eq(approvalRequests.id, request.id));
    await p2pAudit(tx, session, companyId, 'approval_request', request.id, approve ? 'APPROVE' : 'REJECT', { status: 'PENDING' }, { status: approve ? 'APPROVED' : 'REJECTED', decisionNote: note ?? null });
    return invoiceDto(tx, inv);
  });
}

/**
 * Posts a supplier invoice (rule P2P-INV-1, defaults D-40, D-42, D-47, D-52, D-53): Dr GR/IR for the received value of the
 * quantity invoiced, the price difference to the PO line's account, Dr input VAT, Cr AP control for the gross; opens the AP item.
 * An EXCEPTION needs an approved override for exactly this gross by someone other than the invoice's creator. The poster must
 * not be the person who approved the order (D-45). Exactly once, as receipts.
 */
export async function postInvoice(db: Database, session: Session, companyId: string, id: string) {
  const settings = await settingsOf(db, companyId);
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const inv = await getInvoice(tx, companyId, id, true);
    if (await findPostingEvent(tx, companyId, 'supplier_invoice', id, 'SUPPLIER_INVOICE_POSTED')) return invoiceDto(tx, inv);
    // T-17f (D-78 to D-81): amounts are in the invoice's currency at its decimals; GR/IR is cleared at the receipts' base value.
    const currency = inv.currency.trim();
    const foreign = currency !== base.code;
    const s = foreign ? await currencyScaleOf(tx, currency) : base.scale;
    const ap = await apAccountFor(tx, companyId, currency, base.code, settings);
    if (inv.status !== 'DRAFT') throw p2pRefused([`${inv.number} is ${inv.status.toLowerCase()}`]);
    const po = await getPurchaseOrder(tx, companyId, inv.poId, true);
    if (po.approvedBy && po.approvedBy === session.user.id) throw sodRefused(`You approved ${po.number}; someone else must post invoices against it (segregation of duties)`);
    const period = await openPeriodFor(tx, companyId, inv.postingDate);
    const pl = await poLines(tx, po.id, true);
    const match = await runMatch(tx, companyId, inv, pl);
    if (match.errors.length) throw p2pRefused(match.errors);
    if (match.outcome === 'EXCEPTION') {
      const [request] = inv.overrideRequestId ? await tx.select().from(approvalRequests).where(eq(approvalRequests.id, inv.overrideRequestId)) : [];
      if (!request || request.status !== 'APPROVED' || request.documentType !== OVERRIDE_APPROVAL_TYPE || request.documentId !== inv.id || compareDecimal(request.amount, overrideAmount(inv)) !== 0 || request.decidedBy === inv.createdBy) {
        throw new AppError(422, 'match_exception', 'The invoice does not match its order and receipts', match.exceptions.join('; '), { errors: match.exceptions.map(message => ({ in: 'body', path: '', message })), match });
      }
    }
    const lines = await tx.select().from(supplierInvoiceLines).where(eq(supplierInvoiceLines.invoiceId, id)).orderBy(asc(supplierInvoiceLines.lineNo));
    const dim = await dimensionCodes(tx, pl.flatMap(l => [l.costCenterId, l.profitCenterId]));
    const code = await accountCodes(tx, companyId);
    // GR/IR clearing per line: the PO price of the quantity invoiced, capped at what is still uncleared; the line that brings the
    // invoiced quantity up to the received quantity clears the exact remainder, so GR/IR goes back to zero without rounding residue.
    const cleared = lines.map(l => {
      const p = pl.find(x => x.id === l.poLineId)!;
      const remaining = subtractDecimal(p.receivedValue, p.clearedValue, s);
      const invoiced = addDecimal(p.invoicedQty, l.quantity, QTY);
      let clearing = compareDecimal(invoiced, p.receivedQty, QTY) >= 0 ? remaining : multiplyAndRound(l.quantity, p.unitPrice, s);
      if (compareDecimal(clearing, remaining, s) > 0) clearing = remaining;
      if (compareDecimal(clearing, '0', s) < 0) clearing = '0';
      clearing = addDecimal(clearing, '0', s);
      const remainingBase = subtractDecimal(p.receivedBase, p.clearedBase, base.scale);
      const clearingBase = foreign ? proportionalBase(clearing, remaining, remainingBase, s, base.scale) : clearing;
      return { line: l, po: p, clearing, clearingBase };
    });
    // Input VAT per account from the tax codes; a stated-vs-computed difference (only possible with an approved override) goes
    // to the largest VAT group so AP carries exactly the supplier's gross.
    const taxes = await tx.select().from(taxCodes).where(eq(taxCodes.companyId, companyId));
    const vatGroups = new Map<string, string>();
    for (const l of lines) {
      const tax = taxes.find(t => t.id === l.taxCodeId)!;
      if (compareDecimal(l.vatAmount, '0', s) === 0) continue;
      if (!tax.inputAccountId) throw p2pRefused([`Line ${l.lineNo}: tax code ${tax.code} has no input VAT account`]);
      const acc = code(tax.inputAccountId);
      vatGroups.set(acc, addDecimal(vatGroups.get(acc) ?? '0', l.vatAmount, s));
    }
    const vatDiff = subtractDecimal(inv.statedVat, match.computed.vat, s);
    if (compareDecimal(vatDiff, '0', s) !== 0) {
      const largest = [...vatGroups.entries()].sort((a, b) => compareDecimal(b[1], a[1], s))[0];
      if (!largest) throw p2pRefused(['The invoice states VAT but none of its lines carries an input VAT tax code']);
      vatGroups.set(largest[0], addDecimal(largest[1], vatDiff, s));
    }
    const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, inv.supplierId));
    const common = {
      lines: cleared.map(c => ({ accountCode: code(c.po.accountId), clearing: c.clearing, clearingBase: c.clearingBase, net: c.line.netAmount, description: `${inv.number} ${c.line.description}`, costCenter: dim(c.po.costCenterId), profitCenter: dim(c.po.profitCenterId) })),
      vat: [...vatGroups.entries()].map(([accountCode, amount]) => ({ accountCode, amount })),
      grirAccountCode: settings.grirAccountCode,
      apAccountCode: ap.code,
      gross: inv.statedGross,
      reference: `${inv.number} (${inv.supplierInvoiceNo})`,
      supplier: supplier!.name
    };
    let postingLines;
    if (foreign) {
      const [fin] = await tx.select({ fx: financeSettings.fxGainLossAccountId }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
      if (!fin) throw p2pRefused(['Set the FX gain or loss account in the finance settings before posting invoices in a foreign currency (default D-80)']);
      postingLines = foreignInvoicePostingLines({ ...common, fxAccountCode: code(fin.fx), currency, rate: inv.exchangeRate }, s, base.scale);
    } else postingLines = invoicePostingLines(common, s);
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'AP_INVOICE', date: inv.postingDate, period, reference: inv.number, narration: `Supplier invoice ${inv.supplierInvoiceNo} of ${supplier!.name}, ${po.number}` },
      postingLines,
      'POST',
      { source: 'supplier_invoice', number: inv.number, rule: INVOICE_RULE }
    );
    for (const c of cleared) {
      await tx.update(supplierInvoiceLines).set({ clearing: c.clearing, clearingBase: c.clearingBase }).where(eq(supplierInvoiceLines.id, c.line.id));
      await tx
        .update(purchaseOrderLines)
        .set({ invoicedQty: addDecimal(c.po.invoicedQty, c.line.quantity, QTY), clearedValue: addDecimal(c.po.clearedValue, c.clearing, s), clearedBase: addDecimal(c.po.clearedBase, c.clearingBase, base.scale) })
        .where(eq(purchaseOrderLines.id, c.po.id));
    }
    const due = dueDate(inv.invoiceDate, supplier!.paymentTermsDays);
    const { outcome, ...rest } = match;
    const [after] = await tx
      .update(supplierInvoices)
      .set({ status: 'POSTED', journalId: journal.id, dueDate: due, matchOutcome: outcome, matchResult: rest, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(supplierInvoices.id, id))
      .returning();
    await tx.insert(apOpenItems).values({ tenantId: session.tenantId, companyId, supplierId: inv.supplierId, invoiceId: id, documentDate: inv.invoiceDate, dueDate: due, currency, amount: inv.statedGross, baseAmount: inv.baseGross ?? inv.statedGross });
    await recordPostingEvent(tx, session, companyId, { sourceType: 'supplier_invoice', sourceId: id, eventType: 'SUPPLIER_INVOICE_POSTED', ruleId: INVOICE_RULE, journalId: journal.id });
    await p2pAudit(tx, session, companyId, 'supplier_invoice', id, 'POST', { status: inv.status }, { status: 'POSTED', journal: journal.number, match: outcome, dueDate: due, gross: inv.statedGross, currency, rate: inv.exchangeRate });
    return invoiceDto(tx, after!);
  });
}

/** Reverses a posted, unpaid invoice: equal and opposite journal, its PO quantities and GR/IR clearing restored, AP item reversed. */
export async function reverseInvoice(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const inv = await getInvoice(tx, companyId, id, true);
    if (inv.status !== 'POSTED' || !inv.journalId) throw p2pRefused([`${inv.number} is ${inv.status.toLowerCase()}; only a posted invoice can be reversed`]);
    await assertOrderOpen(tx, companyId, inv.poId);
    const [item] = await tx.select().from(apOpenItems).where(eq(apOpenItems.invoiceId, id)).for('update');
    if (!item || item.status !== 'OPEN' || compareDecimal(item.settledAmount, '0') !== 0) throw p2pRefused([`${inv.number} has been paid or settled and cannot be reversed; reverse its payments first (T-19a)`]);
    const [note] = await tx.select({ number: supplierCreditNotes.number }).from(supplierCreditNotes).where(and(eq(supplierCreditNotes.invoiceId, id), eq(supplierCreditNotes.status, 'POSTED'))).limit(1);
    if (note) throw p2pRefused([`${inv.number} has a posted credit or debit note (${note.number}); reverse the note first`]);
    const pl = await poLines(tx, inv.poId, true);
    const lines = await tx.select().from(supplierInvoiceLines).where(eq(supplierInvoiceLines.invoiceId, id));
    const { period, date } = await reversalPeriod(tx, companyId);
    const original = await getJournal(tx, companyId, inv.journalId);
    const reversal = await postReversal(tx, session, companyId, original, period, date, reason);
    for (const l of lines) {
      const p = pl.find(x => x.id === l.poLineId)!;
      await tx
        .update(purchaseOrderLines)
        .set({ invoicedQty: subtractDecimal(p.invoicedQty, l.quantity, QTY), clearedValue: subtractDecimal(p.clearedValue, l.clearing, 3), clearedBase: subtractDecimal(p.clearedBase, l.clearingBase, 3) })
        .where(eq(purchaseOrderLines.id, p.id));
      p.invoicedQty = subtractDecimal(p.invoicedQty, l.quantity, QTY);
      p.clearedValue = subtractDecimal(p.clearedValue, l.clearing, 3);
      p.clearedBase = subtractDecimal(p.clearedBase, l.clearingBase, 3);
    }
    await tx.update(apOpenItems).set({ status: 'REVERSED' }).where(eq(apOpenItems.id, item.id));
    const [after] = await tx.update(supplierInvoices).set({ status: 'REVERSED', reversalJournalId: reversal.id }).where(eq(supplierInvoices.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: 'supplier_invoice', sourceId: id, eventType: 'SUPPLIER_INVOICE_REVERSED', ruleId: INVOICE_RULE, journalId: reversal.id });
    await p2pAudit(tx, session, companyId, 'supplier_invoice', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', journal: reversal.number, reason });
    return invoiceDto(tx, after!);
  });
}

/** Puts a posted invoice on hold (not ready for payment) or releases it (default D-52). */
export async function holdInvoice(db: Database, session: Session, companyId: string, id: string, onHold: boolean, reason: string | undefined) {
  return db.transaction(async tx => {
    const inv = await getInvoice(tx, companyId, id, true);
    if (inv.status !== 'POSTED') throw p2pRefused([`${inv.number} is ${inv.status.toLowerCase()}; only a posted invoice can be held or released`]);
    if (inv.onHold === onHold) throw p2pRefused([`${inv.number} is already ${onHold ? 'on hold' : 'released'}`]);
    const [after] = await tx.update(supplierInvoices).set({ onHold }).where(eq(supplierInvoices.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'supplier_invoice', id, onHold ? 'HOLD' : 'RELEASE', { onHold: inv.onHold }, { onHold, reason: reason ?? null });
    return invoiceDto(tx, after!);
  });
}

export async function cancelInvoice(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const inv = await getInvoice(tx, companyId, id, true);
    if (inv.status !== 'DRAFT') throw p2pRefused([`${inv.number} is ${inv.status.toLowerCase()}; only a draft can be cancelled (reverse a posted invoice)`]);
    if (inv.overrideRequestId) {
      await tx.update(approvalRequests).set({ status: 'CANCELLED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: reason }).where(and(eq(approvalRequests.id, inv.overrideRequestId), eq(approvalRequests.status, 'PENDING')));
    }
    const [after] = await tx.update(supplierInvoices).set({ status: 'CANCELLED' }).where(eq(supplierInvoices.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'supplier_invoice', id, 'CANCEL', { status: inv.status }, { status: 'CANCELLED', reason });
    return invoiceDto(tx, after!);
  });
}

export async function listInvoices(db: Database, companyId: string, status?: Invoice['status']) {
  const rows = await db
    .select()
    .from(supplierInvoices)
    .where(and(eq(supplierInvoices.companyId, companyId), status ? eq(supplierInvoices.status, status) : undefined))
    .orderBy(desc(supplierInvoices.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => invoiceDto(db, r)));
}

export const getInvoiceDto = async (db: Database, companyId: string, id: string) => invoiceDto(db, await getInvoice(db, companyId, id));

// ---------- AP sub-ledger ----------

export async function listOpenItems(db: Database, companyId: string, filter: { status?: 'OPEN' | 'CLOSED' | 'REVERSED' | undefined; dueBy?: string | undefined; readyOnly?: boolean }) {
  // A credit or debit note's item (T-17d, D-64) is listed with the invoice it reduces: it is ready for payment when that invoice is.
  const rows = await db
    .select({ item: apOpenItems, invoice: supplierInvoices, note: supplierCreditNotes, supplier: suppliers, settledBase: apSettledBase })
    .from(apOpenItems)
    .leftJoin(supplierCreditNotes, eq(supplierCreditNotes.id, apOpenItems.creditNoteId))
    .innerJoin(supplierInvoices, eq(supplierInvoices.id, sql`coalesce(${apOpenItems.invoiceId}, ${supplierCreditNotes.invoiceId})`))
    .innerJoin(suppliers, eq(suppliers.id, apOpenItems.supplierId))
    .where(
      and(
        eq(apOpenItems.companyId, companyId),
        filter.status ? eq(apOpenItems.status, filter.status) : undefined,
        filter.dueBy ? lte(apOpenItems.dueDate, filter.dueBy) : undefined,
        filter.readyOnly ? and(eq(apOpenItems.status, 'OPEN'), eq(supplierInvoices.status, 'POSTED'), eq(supplierInvoices.onHold, false)) : undefined
      )
    )
    .orderBy(asc(apOpenItems.dueDate), asc(supplierInvoices.number), asc(apOpenItems.createdAt));
  return rows.map(r => ({
    id: r.item.id,
    documentType: (r.note ? r.note.kind : 'INVOICE') as 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE',
    invoiceId: r.invoice.id,
    invoiceNumber: r.invoice.number,
    supplierInvoiceNo: r.invoice.supplierInvoiceNo,
    creditNoteId: r.note?.id ?? null,
    documentNumber: r.note?.number ?? r.invoice.number,
    supplierId: r.supplier.id,
    supplierName: r.supplier.name,
    documentDate: r.item.documentDate,
    dueDate: r.item.dueDate,
    currency: r.item.currency.trim(),
    amount: r.item.amount,
    baseAmount: r.item.baseAmount,
    /** T-19a (D-133): what posted supplier payments settled, and what is still open (payments are in the base currency only). */
    settledAmount: r.item.settledAmount,
    outstanding: subtractDecimal(r.item.amount, r.item.settledAmount, 3),
    /** T-19i (D-211): the booked base value payments released, and what is still carried. */
    settledBase: normalizeDecimal(r.settledBase, 3),
    outstandingBase: subtractDecimal(r.item.baseAmount, r.settledBase, 3),
    status: r.item.status,
    onHold: r.invoice.onHold
  }));
}

/**
 * Sub-ledger to ledger reconciliation (ADR 0006 acceptance criterion): the AP control movements posted by the sub-ledger equal
 * the open items, and the GR/IR balance equals the received value not yet cleared by invoices. The AP control account also carries
 * the demo's opening balance, which predates the sub-ledger; it is reported separately, not hidden. T-17f (D-81): every AP control
 * account counts (one per currency); each one kept in a foreign currency is also reconciled in its own currency. Revaluation
 * journals have no posting event, so they show in the ledger balance but not in what the sub-ledger posted.
 */
export async function reconciliation(db: Database, companyId: string) {
  const settings = await settingsOf(db, companyId);
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  const fromSubLedger = sql`exists (select 1 from ${postingEvents} pe where pe.journal_id = ${journalEntries.id})`;
  const balance = async (accountIds: string[], subLedgerOnly: boolean) => {
    if (!accountIds.length) return addDecimal('0', '0', s);
    const [row] = await db
      .select({ total: sql<string>`coalesce(sum(${journalLines.baseCredit} - ${journalLines.baseDebit}), 0)::text` })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(and(inArray(journalLines.accountId, accountIds), eq(journalEntries.status, 'POSTED'), subLedgerOnly ? fromSubLedger : undefined));
    return addDecimal(row!.total, '0', s);
  };
  const apAccounts = (await db.select().from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.controlKind, 'AP')))).sort((a, b) => a.code.localeCompare(b.code));
  const apIds = [...new Set([settings.apAccountId, ...apAccounts.map(a => a.id)])];
  const [open] = await db.select({ total: sql<string>`coalesce(sum(${apOpenItems.baseAmount} - ${apSettledBase}), 0)::text` }).from(apOpenItems).where(and(eq(apOpenItems.companyId, companyId), eq(apOpenItems.status, 'OPEN')));
  const [grir] = await db
    .select({ total: sql<string>`coalesce(sum(${purchaseOrderLines.receivedBase} - ${purchaseOrderLines.clearedBase}), 0)::text` })
    .from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.companyId, companyId));
  const apGl = await balance(apIds, false);
  const apFromSubLedger = await balance(apIds, true);
  const apItems = addDecimal(open!.total, '0', s);
  const grirGl = await balance([settings.grirAccountId], false);
  const grirOpen = addDecimal(grir!.total, '0', s);
  // Each AP control account kept in a foreign currency: what the sub-ledger posted in that currency against its open items.
  const byCurrency = [];
  for (const account of apAccounts.filter(a => a.currency && a.currency.trim() !== base.code)) {
    const currency = account.currency!.trim();
    const scale = await currencyScaleOf(db, currency);
    const [ledger] = await db
      .select({
        amount: sql<string>`coalesce(sum(case when ${journalLines.currency} = ${currency} then ${journalLines.credit} - ${journalLines.debit} else 0 end), 0)::text`,
        base: sql<string>`coalesce(sum(${journalLines.baseCredit} - ${journalLines.baseDebit}), 0)::text`
      })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(and(eq(journalLines.accountId, account.id), eq(journalEntries.status, 'POSTED'), fromSubLedger));
    const [items] = await db
      .select({ amount: sql<string>`coalesce(sum(${apOpenItems.amount} - ${apOpenItems.settledAmount}), 0)::text`, base: sql<string>`coalesce(sum(${apOpenItems.baseAmount} - ${apSettledBase}), 0)::text` })
      .from(apOpenItems)
      .where(and(eq(apOpenItems.companyId, companyId), eq(apOpenItems.status, 'OPEN'), eq(apOpenItems.currency, currency)));
    const ledgerAmount = addDecimal(ledger!.amount, '0', scale);
    const openAmount = addDecimal(items!.amount, '0', scale);
    byCurrency.push({
      accountCode: account.code,
      currency,
      postedBySubLedger: ledgerAmount,
      openItems: openAmount,
      postedBySubLedgerBase: addDecimal(ledger!.base, '0', s),
      openItemsBase: addDecimal(items!.base, '0', s),
      ledgerBalanceBase: await balance([account.id], false),
      difference: subtractDecimal(ledgerAmount, openAmount, scale),
      reconciled: compareDecimal(ledgerAmount, openAmount, scale) === 0
    });
  }
  return {
    currency: base.code,
    payables: {
      accountCode: settings.apAccountCode,
      accountCodes: apAccounts.map(a => a.code),
      ledgerBalance: apGl,
      postedBySubLedger: apFromSubLedger,
      balanceBeforeSubLedger: subtractDecimal(apGl, apFromSubLedger, s),
      openItems: apItems,
      difference: subtractDecimal(apFromSubLedger, apItems, s),
      reconciled: compareDecimal(apFromSubLedger, apItems, s) === 0 && byCurrency.every(c => c.reconciled),
      byCurrency
    },
    goodsReceivedNotInvoiced: {
      accountCode: settings.grirAccountCode,
      ledgerBalance: grirGl,
      receivedNotCleared: grirOpen,
      difference: subtractDecimal(grirGl, grirOpen, s),
      reconciled: compareDecimal(grirGl, grirOpen, s) === 0
    }
  };
}

export async function listPostingEvents(db: Database, companyId: string, filter: { sourceType?: string | undefined; sourceId?: string | undefined }) {
  const rows = await db
    .select({ event: postingEvents, number: journalEntries.number })
    .from(postingEvents)
    .innerJoin(journalEntries, eq(journalEntries.id, postingEvents.journalId))
    .where(and(eq(postingEvents.companyId, companyId), filter.sourceType ? eq(postingEvents.sourceType, filter.sourceType) : undefined, filter.sourceId ? eq(postingEvents.sourceId, filter.sourceId) : undefined))
    .orderBy(desc(postingEvents.createdAt))
    .limit(200);
  return rows.map(r => ({
    id: r.event.id,
    sourceType: r.event.sourceType,
    sourceId: r.event.sourceId,
    eventType: r.event.eventType,
    ruleId: r.event.ruleId,
    journalId: r.event.journalId,
    journalNumber: r.number,
    createdByLabel: r.event.createdByLabel,
    createdAt: r.event.createdAt.toISOString()
  }));
}

