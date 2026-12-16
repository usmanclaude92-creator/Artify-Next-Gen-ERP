import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  CREDIT_NOTE_RULE,
  RETURN_RULE,
  addDecimal,
  compareDecimal,
  creditNotePostingLines,
  multiplyAndRound,
  percentOf,
  returnPostingLines,
  subtractDecimal,
  sumDecimal
} from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import {
  apOpenItems,
  goodsReceiptLines,
  numberSeries,
  purchaseOrderLines,
  purchaseReturnLines,
  purchaseReturns,
  supplierCreditNoteLines,
  supplierCreditNotes,
  supplierInvoiceLines,
  suppliers,
  taxCodes
} from '../db/schema.ts';
import { conflict, notFound } from '../errors.ts';
import { getJournal, postReversal, postSystemJournal } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, findPostingEvent, p2pAudit, p2pRefused, pgCode, recordPostingEvent, settingsOf, sodRefused, yearOf } from './common.ts';
import { accountCodes, dimensionCodes, getInvoice, getReceipt, openPeriodFor, reversalPeriod } from './documents.ts';
import { assertOrderOpen, getPurchaseOrder, poLines } from './purchasing.ts';

// Purchase returns, supplier credit notes and our debit notes (plan T-17d, defaults D-60 to D-67). A return posts its receipt in
// reverse; a credit or debit note posts its invoice in reverse and opens a negative AP item. Both post exactly once through the
// posting layer and are corrected only by reversal, as receipts and invoices are.

type Return = typeof purchaseReturns.$inferSelect;
type Note = typeof supplierCreditNotes.$inferSelect;

const QTY = 3;

async function requireSeries(db: Database, companyId: string, documentType: string, what: string) {
  const [series] = await db.select({ id: numberSeries.id }).from(numberSeries).where(and(eq(numberSeries.companyId, companyId), eq(numberSeries.documentType, documentType)));
  if (!series) throw p2pRefused([`${what} are not set up for this company (no ${documentType} number series)`]);
}

// ---------- purchase returns ----------

export interface ReturnInput {
  receiptId: string;
  returnDate: string;
  reason: string;
  lines: { receiptLineId: string; quantity: string }[];
}

/** Quantity and value already returned per receipt line, by posted returns (a reversed return gives its quantity back). */
async function returnedByLine(db: Database, receiptLineIds: string[]) {
  if (!receiptLineIds.length) return new Map<string, { qty: string; value: string }>();
  const rows = await db
    .select({ receiptLineId: purchaseReturnLines.receiptLineId, qty: sql<string>`sum(${purchaseReturnLines.quantity})::text`, value: sql<string>`sum(${purchaseReturnLines.value})::text` })
    .from(purchaseReturnLines)
    .innerJoin(purchaseReturns, eq(purchaseReturns.id, purchaseReturnLines.returnId))
    .where(and(inArray(purchaseReturnLines.receiptLineId, receiptLineIds), eq(purchaseReturns.status, 'POSTED')))
    .groupBy(purchaseReturnLines.receiptLineId);
  return new Map(rows.map(r => [r.receiptLineId, { qty: r.qty, value: r.value }]));
}

async function returnDto(db: Database, r: Return) {
  const lines = await db.select().from(purchaseReturnLines).where(eq(purchaseReturnLines.returnId, r.id)).orderBy(asc(purchaseReturnLines.lineNo));
  const receipt = await getReceipt(db, r.companyId, r.receiptId);
  const po = await getPurchaseOrder(db, r.companyId, r.poId);
  const pl = await poLines(db, r.poId);
  return {
    id: r.id,
    number: r.number,
    poId: r.poId,
    poNumber: po.number,
    receiptId: r.receiptId,
    receiptNumber: receipt.number,
    returnDate: r.returnDate,
    reason: r.reason,
    status: r.status,
    journalId: r.journalId,
    reversalJournalId: r.reversalJournalId,
    createdByLabel: r.createdByLabel,
    postedByLabel: r.postedByLabel,
    value: sumDecimal(lines.map(l => l.value), 3),
    lines: lines.map(l => {
      const p = pl.find(x => x.id === l.poLineId);
      return { id: l.id, lineNo: l.lineNo, receiptLineId: l.receiptLineId, poLineId: l.poLineId, poLineNo: p?.lineNo ?? 0, description: p?.description ?? '', unitPrice: p?.unitPrice ?? '0', quantity: l.quantity, value: l.value };
    })
  };
}

async function getReturn(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(purchaseReturns).where(and(eq(purchaseReturns.id, id), eq(purchaseReturns.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Purchase return');
  return row;
}

/** Checks return lines against the receipt as it stands: each line once, on the receipt, within what is still returnable. */
async function checkReturnLines(db: Database, receiptId: string, receiptNumber: string, lines: ReturnInput['lines']) {
  const rl = await db.select().from(goodsReceiptLines).where(eq(goodsReceiptLines.receiptId, receiptId)).orderBy(asc(goodsReceiptLines.lineNo));
  const returned = await returnedByLine(db, rl.map(l => l.id));
  const errors: string[] = [];
  const checked = lines.map((l, i) => {
    const r = rl.find(x => x.id === l.receiptLineId);
    if (!r) {
      errors.push(`Line ${i + 1}: the receipt line is not on ${receiptNumber}`);
      return null;
    }
    const before = returned.get(r.id) ?? { qty: '0', value: '0' };
    const returnable = subtractDecimal(r.quantityAccepted, before.qty, QTY);
    if (compareDecimal(l.quantity, '0', QTY) <= 0) errors.push(`Line ${i + 1}: enter a quantity to return`);
    else if (compareDecimal(l.quantity, returnable, QTY) > 0) errors.push(`Line ${i + 1}: ${l.quantity} is more than the ${returnable} accepted on ${receiptNumber} line ${r.lineNo} and not yet returned`);
    return { input: l, receiptLine: r, returnable, returnedValue: before.value };
  });
  if (new Set(lines.map(l => l.receiptLineId)).size !== lines.length) errors.push('Each receipt line may appear once in a return');
  return { errors, checked };
}

/** Returns and notes stay in the base currency in T-17f (default D-82): refused on an order in a foreign currency. */
async function assertBaseCurrencyOrder(db: Database, companyId: string, poId: string, what: string) {
  const po = await getPurchaseOrder(db, companyId, poId);
  const base = await baseCurrencyOf(db, companyId);
  if (po.currency.trim() !== base.code) throw p2pRefused([`${po.number} is in ${po.currency.trim()}; ${what} on orders in a foreign currency are not supported yet (default D-82). Reverse the receipt or invoice instead`]);
}

export async function createReturn(db: Database, session: Session, companyId: string, input: ReturnInput) {
  await requireSeries(db, companyId, 'PRET', 'Purchase returns');
  const receipt = await getReceipt(db, companyId, input.receiptId);
  if (receipt.status !== 'POSTED') throw p2pRefused([`${receipt.number} is ${receipt.status.toLowerCase()}; goods are returned only against a posted receipt (default D-60)`]);
  await assertOrderOpen(db, companyId, receipt.poId);
  await assertBaseCurrencyOrder(db, companyId, receipt.poId, 'returns');
  const errors: string[] = [];
  if (input.returnDate < receipt.receiptDate) errors.push(`The return date is before the receipt date ${receipt.receiptDate}`);
  const { errors: lineErrors, checked } = await checkReturnLines(db, receipt.id, receipt.number, input.lines);
  errors.push(...lineErrors);
  if (errors.length) throw p2pRefused(errors);
  return db.transaction(async tx => {
    const number = await allocateNumber(tx, companyId, 'PRET', yearOf(input.returnDate));
    const [r] = await tx
      .insert(purchaseReturns)
      .values({ tenantId: session.tenantId, companyId, number, poId: receipt.poId, receiptId: receipt.id, returnDate: input.returnDate, reason: input.reason, createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    await tx.insert(purchaseReturnLines).values(checked.map((c, i) => ({ returnId: r!.id, companyId, lineNo: i + 1, receiptLineId: c!.receiptLine.id, poLineId: c!.receiptLine.poLineId, quantity: c!.input.quantity })));
    const dto = await returnDto(tx, r!);
    await p2pAudit(tx, session, companyId, 'purchase_return', r!.id, 'CREATE', null, dto);
    return dto;
  });
}

/**
 * Posts a purchase return (rule P2P-RET-1, defaults D-60, D-61): Dr GR/IR, Cr each PO line's account at the PO price, and lowers the
 * received quantity and value of the order lines. The line that returns everything still returnable on its receipt line takes the
 * exact remaining value, so no rounding residue stays in GR/IR. Same segregation of duties as receipts (D-45). Exactly once.
 */
export async function postReturn(db: Database, session: Session, companyId: string, id: string) {
  const settings = await settingsOf(db, companyId);
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const ret = await getReturn(tx, companyId, id, true);
    if (await findPostingEvent(tx, companyId, 'purchase_return', id, 'PURCHASE_RETURN_POSTED')) return returnDto(tx, ret);
    if (ret.status !== 'DRAFT') throw p2pRefused([`${ret.number} is ${ret.status.toLowerCase()}`]);
    await assertOrderOpen(tx, companyId, ret.poId);
    await assertBaseCurrencyOrder(tx, companyId, ret.poId, 'returns');
    const receipt = await getReceipt(tx, companyId, ret.receiptId, true);
    if (receipt.status !== 'POSTED') throw p2pRefused([`${receipt.number} is ${receipt.status.toLowerCase()}; goods are returned only against a posted receipt`]);
    const po = await getPurchaseOrder(tx, companyId, ret.poId, true);
    if (session.user.id === po.createdBy) throw sodRefused(`You created ${po.number}; someone else must record goods returned against it (segregation of duties)`);
    const period = await openPeriodFor(tx, companyId, ret.returnDate);
    const pl = await poLines(tx, po.id, true);
    const lines = await tx.select().from(purchaseReturnLines).where(eq(purchaseReturnLines.returnId, id)).orderBy(asc(purchaseReturnLines.lineNo));
    const { errors, checked } = await checkReturnLines(tx, receipt.id, receipt.number, lines.map(l => ({ receiptLineId: l.receiptLineId, quantity: l.quantity })));
    if (errors.length) throw p2pRefused(errors);
    const valued = lines.map((l, i) => {
      const c = checked[i]!;
      const p = pl.find(x => x.id === l.poLineId)!;
      const value = compareDecimal(l.quantity, c.returnable, QTY) === 0 ? subtractDecimal(c.receiptLine.value, c.returnedValue, s) : multiplyAndRound(l.quantity, p.unitPrice, s);
      return { line: l, po: p, value: addDecimal(value, '0', s) };
    });
    const total = sumDecimal(valued.map(v => v.value), s);
    if (compareDecimal(total, '0', s) === 0) throw p2pRefused([`${ret.number} has no value to post`]);
    const dim = await dimensionCodes(tx, pl.flatMap(l => [l.costCenterId, l.profitCenterId]));
    const code = await accountCodes(tx, companyId);
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'GOODS_RECEIPT', date: ret.returnDate, period, reference: ret.number, narration: `Goods returned from ${receipt.number}, ${po.number}: ${ret.reason}`.slice(0, 500) },
      returnPostingLines(
        valued.map(v => ({ accountCode: code(v.po.accountId), value: v.value, description: `${ret.number} ${v.po.description}`, costCenter: dim(v.po.costCenterId), profitCenter: dim(v.po.profitCenterId) })),
        settings.grirAccountCode,
        ret.number,
        s
      ),
      'POST',
      { source: 'purchase_return', number: ret.number, rule: RETURN_RULE }
    );
    for (const v of valued) {
      await tx.update(purchaseReturnLines).set({ value: v.value }).where(eq(purchaseReturnLines.id, v.line.id));
      await tx
        .update(purchaseOrderLines)
        .set({ receivedQty: subtractDecimal(v.po.receivedQty, v.line.quantity, QTY), receivedValue: subtractDecimal(v.po.receivedValue, v.value, s), receivedBase: subtractDecimal(v.po.receivedBase, v.value, s) })
        .where(eq(purchaseOrderLines.id, v.po.id));
    }
    const [after] = await tx
      .update(purchaseReturns)
      .set({ status: 'POSTED', journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(purchaseReturns.id, id))
      .returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: 'purchase_return', sourceId: id, eventType: 'PURCHASE_RETURN_POSTED', ruleId: RETURN_RULE, journalId: journal.id });
    await p2pAudit(tx, session, companyId, 'purchase_return', id, 'POST', { status: ret.status }, { status: 'POSTED', journal: journal.number, value: total });
    return returnDto(tx, after!);
  });
}

/** Reverses a posted return: the goods count as received again. Refused when that would exceed the ordered quantity. */
export async function reverseReturn(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const ret = await getReturn(tx, companyId, id, true);
    if (ret.status !== 'POSTED' || !ret.journalId) throw p2pRefused([`${ret.number} is ${ret.status.toLowerCase()}; only a posted return can be reversed`]);
    await assertOrderOpen(tx, companyId, ret.poId);
    const pl = await poLines(tx, ret.poId, true);
    const lines = await tx.select().from(purchaseReturnLines).where(eq(purchaseReturnLines.returnId, id));
    const errors: string[] = [];
    for (const l of lines) {
      const p = pl.find(x => x.id === l.poLineId)!;
      if (compareDecimal(addDecimal(p.receivedQty, l.quantity, QTY), p.quantity, QTY) > 0) errors.push(`PO line ${p.lineNo} has been received again since the return; reversing it would exceed the ordered quantity`);
    }
    if (errors.length) throw p2pRefused(errors);
    const { period, date } = await reversalPeriod(tx, companyId);
    const reversal = await postReversal(tx, session, companyId, await getJournal(tx, companyId, ret.journalId), period, date, reason);
    for (const l of lines) {
      const p = pl.find(x => x.id === l.poLineId)!;
      p.receivedQty = addDecimal(p.receivedQty, l.quantity, QTY);
      p.receivedValue = addDecimal(p.receivedValue, l.value, 3);
      p.receivedBase = addDecimal(p.receivedBase, l.value, 3);
      await tx.update(purchaseOrderLines).set({ receivedQty: p.receivedQty, receivedValue: p.receivedValue, receivedBase: p.receivedBase }).where(eq(purchaseOrderLines.id, p.id));
    }
    const [after] = await tx.update(purchaseReturns).set({ status: 'REVERSED', reversalJournalId: reversal.id }).where(eq(purchaseReturns.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: 'purchase_return', sourceId: id, eventType: 'PURCHASE_RETURN_REVERSED', ruleId: RETURN_RULE, journalId: reversal.id });
    await p2pAudit(tx, session, companyId, 'purchase_return', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', journal: reversal.number, reason });
    return returnDto(tx, after!);
  });
}

export async function cancelReturn(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const ret = await getReturn(tx, companyId, id, true);
    if (ret.status !== 'DRAFT') throw p2pRefused([`${ret.number} is ${ret.status.toLowerCase()}; only a draft can be cancelled (reverse a posted return)`]);
    const [after] = await tx.update(purchaseReturns).set({ status: 'CANCELLED' }).where(eq(purchaseReturns.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'purchase_return', id, 'CANCEL', { status: ret.status }, { status: 'CANCELLED', reason });
    return returnDto(tx, after!);
  });
}

export async function listReturns(db: Database, companyId: string, receiptId?: string) {
  const rows = await db
    .select()
    .from(purchaseReturns)
    .where(and(eq(purchaseReturns.companyId, companyId), receiptId ? eq(purchaseReturns.receiptId, receiptId) : undefined))
    .orderBy(desc(purchaseReturns.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => returnDto(db, r)));
}

export const getReturnDto = async (db: Database, companyId: string, id: string) => returnDto(db, await getReturn(db, companyId, id));

// ---------- supplier credit notes and our debit notes ----------

export type NoteKind = Note['kind'];

export interface NoteInput {
  kind: NoteKind;
  invoiceId: string;
  /** The supplier's credit note number (a credit note only). */
  supplierDocumentNo?: string | undefined;
  documentDate: string;
  postingDate?: string | undefined;
  reason: string;
  /** The supplier's printed figures (a credit note only); they must equal the computed ones (default D-66). */
  statedNet?: string | undefined;
  statedVat?: string | undefined;
  statedGross?: string | undefined;
  lines: { invoiceLineId: string; quantity: string; netAmount: string }[];
}

const SERIES: Record<NoteKind, string> = { CREDIT_NOTE: 'PCN', DEBIT_NOTE: 'PDN' };
const KIND_LABEL: Record<NoteKind, string> = { CREDIT_NOTE: 'credit note', DEBIT_NOTE: 'debit note' };

/** What posted notes have already taken off each invoice line: quantity, net, VAT and GR/IR put back. */
async function creditedByLine(db: Database, invoiceLineIds: string[]) {
  if (!invoiceLineIds.length) return new Map<string, { qty: string; net: string; vat: string; clearing: string }>();
  const rows = await db
    .select({
      invoiceLineId: supplierCreditNoteLines.invoiceLineId,
      qty: sql<string>`sum(${supplierCreditNoteLines.quantity})::text`,
      net: sql<string>`sum(${supplierCreditNoteLines.netAmount})::text`,
      vat: sql<string>`sum(${supplierCreditNoteLines.vatAmount})::text`,
      clearing: sql<string>`sum(${supplierCreditNoteLines.clearing})::text`
    })
    .from(supplierCreditNoteLines)
    .innerJoin(supplierCreditNotes, eq(supplierCreditNotes.id, supplierCreditNoteLines.noteId))
    .where(and(inArray(supplierCreditNoteLines.invoiceLineId, invoiceLineIds), eq(supplierCreditNotes.status, 'POSTED')))
    .groupBy(supplierCreditNoteLines.invoiceLineId);
  return new Map(rows.map(r => [r.invoiceLineId, r]));
}

async function noteDto(db: Database, n: Note) {
  const lines = await db.select().from(supplierCreditNoteLines).where(eq(supplierCreditNoteLines.noteId, n.id)).orderBy(asc(supplierCreditNoteLines.lineNo));
  const [supplier] = await db.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, n.supplierId));
  const inv = await getInvoice(db, n.companyId, n.invoiceId);
  const po = await getPurchaseOrder(db, n.companyId, n.poId);
  const taxIds = [...new Set(lines.map(l => l.taxCodeId))];
  const taxes = taxIds.length ? await db.select({ id: taxCodes.id, code: taxCodes.code }).from(taxCodes).where(inArray(taxCodes.id, taxIds)) : [];
  const invLines = lines.length ? await db.select({ id: supplierInvoiceLines.id, lineNo: supplierInvoiceLines.lineNo }).from(supplierInvoiceLines).where(eq(supplierInvoiceLines.invoiceId, n.invoiceId)) : [];
  return {
    id: n.id,
    number: n.number,
    kind: n.kind,
    supplierId: n.supplierId,
    supplierName: supplier?.name ?? '',
    invoiceId: n.invoiceId,
    invoiceNumber: inv.number,
    supplierInvoiceNo: inv.supplierInvoiceNo,
    poId: n.poId,
    poNumber: po.number,
    supplierDocumentNo: n.supplierDocumentNo,
    documentDate: n.documentDate,
    postingDate: n.postingDate,
    currency: n.currency.trim(),
    reason: n.reason,
    statedNet: n.statedNet,
    statedVat: n.statedVat,
    statedGross: n.statedGross,
    status: n.status,
    journalId: n.journalId,
    reversalJournalId: n.reversalJournalId,
    createdByLabel: n.createdByLabel,
    postedByLabel: n.postedByLabel,
    lines: lines.map(l => ({
      id: l.id,
      lineNo: l.lineNo,
      invoiceLineId: l.invoiceLineId,
      invoiceLineNo: invLines.find(x => x.id === l.invoiceLineId)?.lineNo ?? 0,
      poLineId: l.poLineId,
      description: l.description,
      quantity: l.quantity,
      taxCode: taxes.find(t => t.id === l.taxCodeId)?.code ?? '',
      vatRate: l.vatRate,
      netAmount: l.netAmount,
      vatAmount: l.vatAmount,
      clearing: l.clearing
    }))
  };
}

async function getNote(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(supplierCreditNotes).where(and(eq(supplierCreditNotes.id, id), eq(supplierCreditNotes.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Credit or debit note');
  return row;
}

/**
 * Prices note lines against the invoice as it stands (defaults D-62, D-65): each invoice line once; quantity and net within what
 * earlier posted notes left; VAT at the invoice line's own rate, and the exact remaining VAT when the line's whole net is credited.
 */
async function priceNoteLines(db: Database, invoiceId: string, invoiceNumber: string, lines: NoteInput['lines'], scale: number) {
  const il = await db.select().from(supplierInvoiceLines).where(eq(supplierInvoiceLines.invoiceId, invoiceId)).orderBy(asc(supplierInvoiceLines.lineNo));
  const credited = await creditedByLine(db, il.map(l => l.id));
  const errors: string[] = [];
  const priced = lines.map((l, i) => {
    const where = `Line ${i + 1}`;
    const inv = il.find(x => x.id === l.invoiceLineId);
    if (!inv) {
      errors.push(`${where}: the invoice line is not on ${invoiceNumber}`);
      return null;
    }
    const before = credited.get(inv.id) ?? { qty: '0', net: '0', vat: '0', clearing: '0' };
    const qtyLeft = subtractDecimal(inv.quantity, before.qty, QTY);
    const netLeft = subtractDecimal(inv.netAmount, before.net, scale);
    const qtyZero = compareDecimal(l.quantity, '0', QTY) === 0;
    if (compareDecimal(l.quantity, '0', QTY) < 0 || compareDecimal(l.netAmount, '0', scale) < 0) errors.push(`${where}: quantities and amounts are entered as positive figures`);
    else if (qtyZero && compareDecimal(l.netAmount, '0', scale) === 0) errors.push(`${where}: enter a quantity or an amount to credit`);
    if (compareDecimal(l.quantity, qtyLeft, QTY) > 0) errors.push(`${where}: ${l.quantity} is more than the ${qtyLeft} invoiced on ${invoiceNumber} line ${inv.lineNo} and not yet credited`);
    if (compareDecimal(l.netAmount, netLeft, scale) > 0) errors.push(`${where}: ${l.netAmount} is more than the ${netLeft} net invoiced on ${invoiceNumber} line ${inv.lineNo} and not yet credited`);
    const net = addDecimal(l.netAmount, '0', scale);
    const vat = compareDecimal(net, netLeft, scale) === 0 ? subtractDecimal(inv.vatAmount, before.vat, scale) : percentOf(net, inv.vatRate, scale);
    return { invoiceLine: inv, before, qtyLeft, quantity: addDecimal(l.quantity, '0', QTY), net, vat };
  });
  if (new Set(lines.map(l => l.invoiceLineId)).size !== lines.length) errors.push('Each invoice line may appear once in a note');
  return { errors, priced };
}

export async function createNote(db: Database, session: Session, companyId: string, input: NoteInput) {
  const what = KIND_LABEL[input.kind];
  await requireSeries(db, companyId, SERIES[input.kind], input.kind === 'CREDIT_NOTE' ? 'Supplier credit notes' : 'Debit notes');
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  const inv = await getInvoice(db, companyId, input.invoiceId);
  if (inv.status !== 'POSTED') throw p2pRefused([`${inv.number} is ${inv.status.toLowerCase()}; a ${what} is raised only against a posted invoice (default D-62)`]);
  await assertOrderOpen(db, companyId, inv.poId);
  await assertBaseCurrencyOrder(db, companyId, inv.poId, 'credit and debit notes');
  const errors: string[] = [];
  if (input.documentDate < inv.invoiceDate) errors.push(`The ${what} date is before the invoice date ${inv.invoiceDate}`);
  const docNo = (input.supplierDocumentNo ?? '').trim();
  if (input.kind === 'CREDIT_NOTE' && !docNo) errors.push("Enter the supplier's credit note number");
  if (input.kind === 'DEBIT_NOTE' && docNo) errors.push('A debit note is numbered by us; leave the supplier document number empty');
  const { errors: lineErrors, priced } = await priceNoteLines(db, inv.id, inv.number, input.lines, s);
  errors.push(...lineErrors);
  if (errors.length) throw p2pRefused(errors);
  const net = sumDecimal(priced.map(p => p!.net), s);
  const vat = sumDecimal(priced.map(p => p!.vat), s);
  const gross = addDecimal(net, vat, s);
  if (compareDecimal(gross, '0', s) <= 0) throw p2pRefused([`The ${what} has no amount`]);
  if (input.kind === 'CREDIT_NOTE') {
    const stated = { net: input.statedNet ?? '', vat: input.statedVat ?? '', gross: input.statedGross ?? '' };
    if (!stated.net || !stated.vat || !stated.gross) throw p2pRefused(["Enter the credit note's net, VAT and gross as the supplier printed them"]);
    if (compareDecimal(stated.net, net, s) !== 0 || compareDecimal(stated.vat, vat, s) !== 0 || compareDecimal(stated.gross, gross, s) !== 0) {
      throw p2pRefused([`The supplier's figures (net ${stated.net}, VAT ${stated.vat}, gross ${stated.gross}) differ from the credit computed from the invoice (net ${net}, VAT ${vat}, gross ${gross}); credit notes must match exactly (default D-66)`]);
    }
  }
  try {
    return await db.transaction(async tx => {
      const number = await allocateNumber(tx, companyId, SERIES[input.kind], yearOf(input.documentDate));
      const [n] = await tx
        .insert(supplierCreditNotes)
        .values({
          tenantId: session.tenantId,
          companyId,
          number,
          kind: input.kind,
          supplierId: inv.supplierId,
          invoiceId: inv.id,
          poId: inv.poId,
          supplierDocumentNo: docNo,
          documentDate: input.documentDate,
          postingDate: input.postingDate ?? input.documentDate,
          currency: inv.currency,
          reason: input.reason,
          statedNet: net,
          statedVat: vat,
          statedGross: gross,
          createdBy: session.user.id,
          createdByLabel: session.actorLabel
        })
        .returning();
      await tx.insert(supplierCreditNoteLines).values(
        priced.map((p, i) => ({
          noteId: n!.id,
          companyId,
          lineNo: i + 1,
          invoiceLineId: p!.invoiceLine.id,
          poLineId: p!.invoiceLine.poLineId,
          description: p!.invoiceLine.description,
          quantity: p!.quantity,
          taxCodeId: p!.invoiceLine.taxCodeId,
          vatRate: p!.invoiceLine.vatRate,
          netAmount: p!.net,
          vatAmount: p!.vat
        }))
      );
      const dto = await noteDto(tx, n!);
      await p2pAudit(tx, session, companyId, 'supplier_credit_note', n!.id, 'CREATE', null, dto);
      return dto;
    });
  } catch (error) {
    if (pgCode(error) === '23505') throw conflict('duplicate_supplier_credit_note', `Credit note ${docNo} of this supplier has already been entered`);
    throw error;
  }
}

/**
 * Posts a credit or debit note (rule P2P-CRN-1, defaults D-62 to D-67): Dr AP control for the gross, Cr GR/IR for the received value
 * of the quantity credited (so it can be invoiced again or returned), the rest of the net back to the PO line's account, Cr input VAT;
 * lowers the invoiced quantity and cleared value of the order lines and opens a negative AP item. The poster must be neither the
 * note's creator nor the order's approver (D-67). Exactly once.
 */
export async function postNote(db: Database, session: Session, companyId: string, id: string) {
  const settings = await settingsOf(db, companyId);
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const note = await getNote(tx, companyId, id, true);
    const what = KIND_LABEL[note.kind];
    if (await findPostingEvent(tx, companyId, 'supplier_credit_note', id, 'SUPPLIER_NOTE_POSTED')) return noteDto(tx, note);
    if (note.status !== 'DRAFT') throw p2pRefused([`${note.number} is ${note.status.toLowerCase()}`]);
    await assertOrderOpen(tx, companyId, note.poId);
    await assertBaseCurrencyOrder(tx, companyId, note.poId, 'credit and debit notes');
    if (session.user.id === note.createdBy) throw sodRefused(`You entered ${note.number}; someone else must post it (segregation of duties, default D-67)`);
    const inv = await getInvoice(tx, companyId, note.invoiceId, true);
    if (inv.status !== 'POSTED') throw p2pRefused([`${inv.number} is ${inv.status.toLowerCase()}; a ${what} is posted only against a posted invoice`]);
    const po = await getPurchaseOrder(tx, companyId, note.poId, true);
    if (po.approvedBy && po.approvedBy === session.user.id) throw sodRefused(`You approved ${po.number}; someone else must post ${what}s against it (segregation of duties)`);
    const period = await openPeriodFor(tx, companyId, note.postingDate);
    const pl = await poLines(tx, po.id, true);
    const lines = await tx.select().from(supplierCreditNoteLines).where(eq(supplierCreditNoteLines.noteId, id)).orderBy(asc(supplierCreditNoteLines.lineNo));
    const { errors, priced } = await priceNoteLines(tx, inv.id, inv.number, lines.map(l => ({ invoiceLineId: l.invoiceLineId, quantity: l.quantity, netAmount: l.netAmount })), s);
    if (errors.length) throw p2pRefused(errors);
    // GR/IR put back per line: the PO price of the quantity credited, capped at what the invoice line cleared and earlier notes have
    // not yet put back; the note that credits the line's last quantity puts back the exact remainder.
    const cleared = lines.map((l, i) => {
      const p = priced[i]!;
      const po = pl.find(x => x.id === l.poLineId)!;
      const remaining = subtractDecimal(p.invoiceLine.clearing, p.before.clearing, s);
      let clearing = compareDecimal(l.quantity, '0', QTY) === 0 ? '0' : compareDecimal(l.quantity, p.qtyLeft, QTY) === 0 ? remaining : multiplyAndRound(l.quantity, po.unitPrice, s);
      if (compareDecimal(clearing, remaining, s) > 0) clearing = remaining;
      if (compareDecimal(clearing, po.clearedValue, s) > 0) clearing = po.clearedValue;
      if (compareDecimal(clearing, '0', s) < 0) clearing = '0';
      return { line: l, po, clearing: addDecimal(clearing, '0', s) };
    });
    const taxes = await tx.select().from(taxCodes).where(eq(taxCodes.companyId, companyId));
    const code = await accountCodes(tx, companyId);
    const vatGroups = new Map<string, string>();
    for (const l of lines) {
      if (compareDecimal(l.vatAmount, '0', s) === 0) continue;
      const tax = taxes.find(t => t.id === l.taxCodeId)!;
      if (!tax.inputAccountId) throw p2pRefused([`Line ${l.lineNo}: tax code ${tax.code} has no input VAT account`]);
      const acc = code(tax.inputAccountId);
      vatGroups.set(acc, addDecimal(vatGroups.get(acc) ?? '0', l.vatAmount, s));
    }
    const dim = await dimensionCodes(tx, pl.flatMap(l => [l.costCenterId, l.profitCenterId]));
    const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, note.supplierId));
    const reference = note.supplierDocumentNo ? `${note.number} (${note.supplierDocumentNo})` : note.number;
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'AP_INVOICE', date: note.postingDate, period, reference: note.number, narration: `${note.kind === 'CREDIT_NOTE' ? 'Credit note' : 'Debit note'} on ${inv.number} of ${supplier!.name}: ${note.reason}`.slice(0, 500) },
      creditNotePostingLines(
        {
          lines: cleared.map(c => ({ accountCode: code(c.po.accountId), clearing: c.clearing, net: c.line.netAmount, description: `${note.number} ${c.line.description}`, costCenter: dim(c.po.costCenterId), profitCenter: dim(c.po.profitCenterId) })),
          vat: [...vatGroups.entries()].map(([accountCode, amount]) => ({ accountCode, amount })),
          grirAccountCode: settings.grirAccountCode,
          apAccountCode: settings.apAccountCode,
          gross: note.statedGross,
          reference,
          supplier: supplier!.name
        },
        s
      ),
      'POST',
      { source: 'supplier_credit_note', number: note.number, rule: CREDIT_NOTE_RULE }
    );
    for (const c of cleared) {
      await tx.update(supplierCreditNoteLines).set({ clearing: c.clearing }).where(eq(supplierCreditNoteLines.id, c.line.id));
      c.po.invoicedQty = subtractDecimal(c.po.invoicedQty, c.line.quantity, QTY);
      c.po.clearedValue = subtractDecimal(c.po.clearedValue, c.clearing, s);
      c.po.clearedBase = subtractDecimal(c.po.clearedBase, c.clearing, s);
      await tx.update(purchaseOrderLines).set({ invoicedQty: c.po.invoicedQty, clearedValue: c.po.clearedValue, clearedBase: c.po.clearedBase }).where(eq(purchaseOrderLines.id, c.po.id));
    }
    const [after] = await tx
      .update(supplierCreditNotes)
      .set({ status: 'POSTED', journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(supplierCreditNotes.id, id))
      .returning();
    const negative = subtractDecimal('0', note.statedGross, s);
    await tx.insert(apOpenItems).values({ tenantId: session.tenantId, companyId, supplierId: note.supplierId, creditNoteId: id, documentDate: note.documentDate, dueDate: note.documentDate, currency: note.currency, amount: negative, baseAmount: negative });
    await recordPostingEvent(tx, session, companyId, { sourceType: 'supplier_credit_note', sourceId: id, eventType: 'SUPPLIER_NOTE_POSTED', ruleId: CREDIT_NOTE_RULE, journalId: journal.id });
    await p2pAudit(tx, session, companyId, 'supplier_credit_note', id, 'POST', { status: note.status }, { status: 'POSTED', journal: journal.number, gross: note.statedGross });
    return noteDto(tx, after!);
  });
}

/** Reverses a posted, unsettled note: equal and opposite journal, the order lines' invoiced figures restored, its AP item reversed. */
export async function reverseNote(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const note = await getNote(tx, companyId, id, true);
    if (note.status !== 'POSTED' || !note.journalId) throw p2pRefused([`${note.number} is ${note.status.toLowerCase()}; only a posted note can be reversed`]);
    await assertOrderOpen(tx, companyId, note.poId);
    const [item] = await tx.select().from(apOpenItems).where(eq(apOpenItems.creditNoteId, id)).for('update');
    if (!item || item.status !== 'OPEN' || compareDecimal(item.settledAmount, '0') !== 0) throw p2pRefused([`${note.number} has been settled and cannot be reversed; reverse the payments that used it first (T-19a)`]);
    const pl = await poLines(tx, note.poId, true);
    const lines = await tx.select().from(supplierCreditNoteLines).where(eq(supplierCreditNoteLines.noteId, id));
    const { period, date } = await reversalPeriod(tx, companyId);
    const reversal = await postReversal(tx, session, companyId, await getJournal(tx, companyId, note.journalId), period, date, reason);
    for (const l of lines) {
      const p = pl.find(x => x.id === l.poLineId)!;
      p.invoicedQty = addDecimal(p.invoicedQty, l.quantity, QTY);
      p.clearedValue = addDecimal(p.clearedValue, l.clearing, 3);
      p.clearedBase = addDecimal(p.clearedBase, l.clearing, 3);
      await tx.update(purchaseOrderLines).set({ invoicedQty: p.invoicedQty, clearedValue: p.clearedValue, clearedBase: p.clearedBase }).where(eq(purchaseOrderLines.id, p.id));
    }
    await tx.update(apOpenItems).set({ status: 'REVERSED' }).where(eq(apOpenItems.id, item.id));
    const [after] = await tx.update(supplierCreditNotes).set({ status: 'REVERSED', reversalJournalId: reversal.id }).where(eq(supplierCreditNotes.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: 'supplier_credit_note', sourceId: id, eventType: 'SUPPLIER_NOTE_REVERSED', ruleId: CREDIT_NOTE_RULE, journalId: reversal.id });
    await p2pAudit(tx, session, companyId, 'supplier_credit_note', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', journal: reversal.number, reason });
    return noteDto(tx, after!);
  });
}

export async function cancelNote(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const note = await getNote(tx, companyId, id, true);
    if (note.status !== 'DRAFT') throw p2pRefused([`${note.number} is ${note.status.toLowerCase()}; only a draft can be cancelled (reverse a posted note)`]);
    const [after] = await tx.update(supplierCreditNotes).set({ status: 'CANCELLED' }).where(eq(supplierCreditNotes.id, id)).returning();
    await p2pAudit(tx, session, companyId, 'supplier_credit_note', id, 'CANCEL', { status: note.status }, { status: 'CANCELLED', reason });
    return noteDto(tx, after!);
  });
}

export async function listNotes(db: Database, companyId: string, filter: { invoiceId?: string | undefined; kind?: NoteKind | undefined }) {
  const rows = await db
    .select()
    .from(supplierCreditNotes)
    .where(
      and(
        eq(supplierCreditNotes.companyId, companyId),
        filter.invoiceId ? eq(supplierCreditNotes.invoiceId, filter.invoiceId) : undefined,
        filter.kind ? eq(supplierCreditNotes.kind, filter.kind) : undefined
      )
    )
    .orderBy(desc(supplierCreditNotes.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => noteDto(db, r)));
}

export const getNoteDto = async (db: Database, companyId: string, id: string) => noteDto(db, await getNote(db, companyId, id));
