import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { CUSTOMER_CREDIT_NOTE_RULE, QUANTITY_SCALE, addDecimal, allocateOldestFirst, allocationErrors, compareDecimal, customerCreditNotePostingLines, normalizeDecimal, salesLineAmounts, subtractDecimal, sumDecimal } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { arOpenItems, customerCreditNoteLines, customerCreditNotes, customerInvoiceLines, customerInvoices, customers, journalEntries, receiptAllocations, salesOrderLines, salesOrders, taxCodes } from '../db/schema.ts';
import { notFound } from '../errors.ts';
import { getJournal, postReversal, postSystemJournal } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, findPostingEvent, lineReferences, o2cAudit, o2cRefused, openPeriodFor, recordPostingEvent, reversalPeriod, salesSettingsOf, sodRefused, yearOf, requireBaseCurrencyCustomer } from './common.ts';
import { allocatable, openItemsOf, releaseAllocations, settleItems } from './receipts.ts';

// Customer credit notes (plan T-18d, defaults D-106 to D-110). A credit note credits quantities of one posted invoice's lines at
// that line's price, discount and VAT rate (D-106); it is numbered (SCN) when it posts, by someone other than its creator, and
// posts once under rule O2C-CRN-1: Dr revenue, Dr output VAT, Cr AR control. It is applied to its own invoice first; what the
// invoice no longer owes stays a credit on the customer, allocated later like receipt cash (D-107). A line may record that the goods
// came back: posting then takes the quantity off the order line's delivered and invoiced counters (D-108). Nothing moves in stock
// before Wave 5.

type CreditNote = typeof customerCreditNotes.$inferSelect;

export const CREDIT_NOTE_SOURCE = 'customer_credit_note';

export interface CreditNoteInput {
  invoiceId: string;
  creditDate: string;
  reason: string;
  lines: { invoiceLineId: string; quantity: string; goodsReturned?: boolean | undefined }[];
}

export async function getCreditNote(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(customerCreditNotes).where(and(eq(customerCreditNotes.id, id), eq(customerCreditNotes.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Customer credit note');
  return row;
}

async function journalNumber(db: Database, id: string | null) {
  if (!id) return null;
  const [row] = await db.select({ number: journalEntries.number }).from(journalEntries).where(eq(journalEntries.id, id));
  return row?.number ?? null;
}

export async function creditNoteDto(db: Database, cn: CreditNote) {
  const lines = await db.select().from(customerCreditNoteLines).where(eq(customerCreditNoteLines.creditNoteId, cn.id)).orderBy(asc(customerCreditNoteLines.lineNo));
  const [customer] = await db.select().from(customers).where(eq(customers.id, cn.customerId));
  const [inv] = await db.select().from(customerInvoices).where(eq(customerInvoices.id, cn.invoiceId));
  const invLines = lines.length ? await db.select().from(customerInvoiceLines).where(inArray(customerInvoiceLines.id, lines.map(l => l.invoiceLineId))) : [];
  const refs = await lineReferences(db, cn.companyId);
  const allocations = await db
    .select({ a: receiptAllocations, invoiceNumber: customerInvoices.number })
    .from(receiptAllocations)
    .innerJoin(arOpenItems, eq(arOpenItems.id, receiptAllocations.openItemId))
    .innerJoin(customerInvoices, eq(customerInvoices.id, arOpenItems.invoiceId))
    .where(eq(receiptAllocations.creditNoteId, cn.id))
    .orderBy(asc(receiptAllocations.allocatedAt), asc(arOpenItems.dueDate));
  const base = await baseCurrencyOf(db, cn.companyId);
  return {
    id: cn.id,
    number: cn.number,
    invoiceId: cn.invoiceId,
    invoiceNumber: inv?.number ?? '',
    customerId: cn.customerId,
    customerName: customer?.name ?? '',
    creditDate: cn.creditDate,
    currency: cn.currency.trim(),
    reason: cn.reason,
    netTotal: cn.netTotal,
    vatTotal: cn.vatTotal,
    grossTotal: cn.grossTotal,
    allocatedAmount: cn.allocatedAmount,
    unallocatedAmount: cn.status === 'POSTED' ? subtractDecimal(cn.grossTotal, cn.allocatedAmount, base.scale) : normalizeDecimal('0', base.scale),
    status: cn.status,
    journalId: cn.journalId,
    journalNumber: await journalNumber(db, cn.journalId),
    reversalJournalId: cn.reversalJournalId,
    reversalJournalNumber: await journalNumber(db, cn.reversalJournalId),
    createdByLabel: cn.createdByLabel,
    postedByLabel: cn.postedByLabel,
    postedAt: cn.postedAt?.toISOString() ?? null,
    lines: lines.map(l => ({
      id: l.id,
      lineNo: l.lineNo,
      invoiceLineId: l.invoiceLineId,
      invoiceLineNo: invLines.find(x => x.id === l.invoiceLineId)?.lineNo ?? 0,
      description: l.description,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountPercent: l.discountPercent,
      taxCode: refs.codeOf(l.taxCodeId) ?? '',
      vatRate: l.vatRate,
      netAmount: l.netAmount,
      vatAmount: l.vatAmount,
      goodsReturned: l.goodsReturned
    })),
    allocations: allocations.map(x => ({
      id: x.a.id,
      openItemId: x.a.openItemId,
      invoiceNumber: x.invoiceNumber ?? '',
      amount: x.a.amount,
      allocatedByLabel: x.a.allocatedByLabel,
      allocatedAt: x.a.allocatedAt.toISOString(),
      releasedAt: x.a.releasedAt?.toISOString() ?? null
    }))
  };
}

/** What each invoice line may still be credited: its quantity less what posted credit notes (other than `exclude`) took. */
async function creditedSoFar(db: Database, invoiceId: string, exclude: string | null) {
  const rows = await db
    .select({ invoiceLineId: customerCreditNoteLines.invoiceLineId, quantity: customerCreditNoteLines.quantity, id: customerCreditNotes.id })
    .from(customerCreditNoteLines)
    .innerJoin(customerCreditNotes, eq(customerCreditNotes.id, customerCreditNoteLines.creditNoteId))
    .where(and(eq(customerCreditNotes.invoiceId, invoiceId), eq(customerCreditNotes.status, 'POSTED')));
  const out = new Map<string, string>();
  for (const r of rows) if (r.id !== exclude) out.set(r.invoiceLineId, addDecimal(out.get(r.invoiceLineId) ?? '0', r.quantity, QUANTITY_SCALE));
  return out;
}

type InvoiceLine = typeof customerInvoiceLines.$inferSelect;
type OrderLine = typeof salesOrderLines.$inferSelect;

function lineErrors(input: CreditNoteInput['lines'], invLines: InvoiceLine[], orderLines: OrderLine[], credited: Map<string, string>): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  input.forEach((l, i) => {
    const where = `Line ${i + 1}`;
    const il = invLines.find(x => x.id === l.invoiceLineId);
    if (!il) return void errors.push(`${where}: not a line of this invoice`);
    if (seen.has(il.id)) errors.push(`${where}: invoice line ${il.lineNo} is listed twice`);
    seen.add(il.id);
    if (compareDecimal(l.quantity, '0', QUANTITY_SCALE) <= 0) errors.push(`${where}: the quantity must be positive`);
    const open = subtractDecimal(il.quantity, credited.get(il.id) ?? '0', QUANTITY_SCALE);
    if (compareDecimal(l.quantity, open, QUANTITY_SCALE) > 0) errors.push(`${where}: ${l.quantity} exceeds the ${open} of invoice line ${il.lineNo} not yet credited`);
    const ol = orderLines.find(o => o.id === il.orderLineId);
    if (l.goodsReturned && ol?.lineType !== 'GOODS') errors.push(`${where}: only goods can be returned (invoice line ${il.lineNo} is a service)`);
  });
  return errors;
}

/** Registers a draft credit note against a posted invoice, priced as the invoice lines it credits (D-106). */
export async function createCreditNote(db: Database, session: Session, companyId: string, input: CreditNoteInput) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const [inv] = await tx.select().from(customerInvoices).where(and(eq(customerInvoices.id, input.invoiceId), eq(customerInvoices.companyId, companyId)));
    if (!inv) throw notFound('Customer invoice');
    if (inv.status !== 'POSTED') throw o2cRefused([`The invoice is ${inv.status.toLowerCase()}; a credit note is raised only against a posted invoice (default D-106)`]);
    const [customer] = await tx.select().from(customers).where(eq(customers.id, inv.customerId));
    await requireBaseCurrencyCustomer(tx, companyId, customer!, 'Credit notes');
    const invLines = await tx.select().from(customerInvoiceLines).where(eq(customerInvoiceLines.invoiceId, inv.id));
    const ol = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.orderId, inv.orderId));
    const errors = lineErrors(input.lines, invLines, ol, await creditedSoFar(tx, inv.id, null));
    if (errors.length) throw o2cRefused(errors);
    const lines = input.lines.map((l, i) => {
      const il = invLines.find(x => x.id === l.invoiceLineId)!;
      const amounts = salesLineAmounts({ quantity: l.quantity, unitPrice: il.unitPrice, discountPercent: il.discountPercent, vatRate: il.vatRate }, base.scale);
      return { lineNo: i + 1, invoiceLineId: il.id, description: il.description, quantity: l.quantity, unitPrice: il.unitPrice, discountPercent: il.discountPercent, taxCodeId: il.taxCodeId, vatRate: il.vatRate, netAmount: amounts.net, vatAmount: amounts.vat, goodsReturned: !!l.goodsReturned };
    });
    const net = sumDecimal(lines.map(l => l.netAmount), base.scale);
    const vat = sumDecimal(lines.map(l => l.vatAmount), base.scale);
    const gross = addDecimal(net, vat, base.scale);
    if (compareDecimal(gross, '0', base.scale) <= 0) throw o2cRefused(['The credit note has no value to post']);
    const [cn] = await tx
      .insert(customerCreditNotes)
      .values({ tenantId: session.tenantId, companyId, invoiceId: inv.id, customerId: inv.customerId, creditDate: input.creditDate, currency: base.code, reason: input.reason, netTotal: net, vatTotal: vat, grossTotal: gross, createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    await tx.insert(customerCreditNoteLines).values(lines.map(l => ({ ...l, creditNoteId: cn!.id, companyId })));
    const dto = await creditNoteDto(tx, cn!);
    await o2cAudit(tx, session, companyId, 'customer_credit_note', cn!.id, 'CREATE', null, dto);
    return dto;
  });
}

/**
 * Posts a draft credit note once (T-26): by someone other than its creator, in the open period of its date, numbered SCN in this
 * transaction; the journal mirrors the invoice lines; returned goods come off the order counters; the note is then applied to its
 * invoice up to what the invoice still owes, and the rest stays a credit on the customer.
 */
export async function postCreditNote(db: Database, session: Session, companyId: string, id: string) {
  const settings = await salesSettingsOf(db, companyId);
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const cn = await getCreditNote(tx, companyId, id, true);
    if (await findPostingEvent(tx, companyId, CREDIT_NOTE_SOURCE, id, 'CUSTOMER_CREDIT_NOTE_POSTED')) return creditNoteDto(tx, cn);
    if (cn.status !== 'DRAFT') throw o2cRefused([`The credit note is ${cn.status.toLowerCase()}`]);
    if (cn.createdBy === session.user.id) throw sodRefused('You entered this credit note; another person must post it (default D-106)');
    const [inv] = await tx.select().from(customerInvoices).where(eq(customerInvoices.id, cn.invoiceId)).for('update');
    if (inv!.status !== 'POSTED') throw o2cRefused([`Invoice ${inv!.number} is ${inv!.status.toLowerCase()}; the credit note cannot post`]);
    const period = await openPeriodFor(tx, companyId, cn.creditDate);
    const lines = await tx.select().from(customerCreditNoteLines).where(eq(customerCreditNoteLines.creditNoteId, id)).orderBy(asc(customerCreditNoteLines.lineNo));
    const invLines = await tx.select().from(customerInvoiceLines).where(eq(customerInvoiceLines.invoiceId, inv!.id));
    const ol = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.orderId, inv!.orderId)).for('update');
    const errors = lineErrors(lines.map(l => ({ invoiceLineId: l.invoiceLineId, quantity: l.quantity, goodsReturned: l.goodsReturned })), invLines, ol, await creditedSoFar(tx, inv!.id, id));
    if (lines.some(l => l.goodsReturned)) {
      const [so] = await tx.select().from(salesOrders).where(eq(salesOrders.id, inv!.orderId));
      if (so!.status !== 'RELEASED') errors.push(`Goods are returned only against a released order; ${so!.number} is ${so!.status.toLowerCase().replace(/_/g, ' ')} (default D-108)`);
    }
    if (errors.length) throw o2cRefused(errors);
    const refs = await lineReferences(tx, companyId);
    const code = (accountId: string | null) => refs.codeOf(accountId) ?? undefined;
    const taxes = await tx.select().from(taxCodes).where(inArray(taxCodes.id, [...new Set(lines.map(l => l.taxCodeId))]));
    const vatGroups = new Map<string, string>();
    for (const l of lines) {
      if (compareDecimal(l.vatAmount, '0', s) === 0) continue;
      const tax = taxes.find(t => t.id === l.taxCodeId)!;
      if (!tax.outputAccountId) throw o2cRefused([`Line ${l.lineNo}: tax code ${tax.code} has no output VAT account`]);
      const acc = code(tax.outputAccountId)!;
      vatGroups.set(acc, addDecimal(vatGroups.get(acc) ?? '0', l.vatAmount, s));
    }
    const [customer] = await tx.select().from(customers).where(eq(customers.id, cn.customerId));
    const number = await allocateNumber(tx, companyId, 'SCN', yearOf(cn.creditDate));
    const postingLines = customerCreditNotePostingLines(
      {
        lines: lines.map(l => {
          const o = ol.find(x => x.id === invLines.find(il => il.id === l.invoiceLineId)!.orderLineId)!;
          const cc = code(o.costCenterId);
          const pc = code(o.profitCenterId);
          return { accountCode: code(o.accountId)!, net: l.netAmount, description: `${number} ${l.description}`, ...(cc ? { costCenter: cc } : {}), ...(pc ? { profitCenter: pc } : {}) };
        }),
        vat: [...vatGroups.entries()].map(([accountCode, amount]) => ({ accountCode, amount })),
        arAccountCode: settings.arAccountCode,
        gross: cn.grossTotal,
        reference: number,
        customer: customer!.name
      },
      s
    );
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'AR_INVOICE', date: cn.creditDate, period, reference: number, narration: `Customer credit note ${number} to ${customer!.name}, against ${inv!.number}` },
      postingLines,
      'POST',
      { source: CREDIT_NOTE_SOURCE, number, rule: CUSTOMER_CREDIT_NOTE_RULE }
    );
    await moveReturnedGoods(tx, lines, invLines, ol, -1);
    await tx.update(customerCreditNotes).set({ status: 'POSTED', number, journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() }).where(eq(customerCreditNotes.id, id));
    // D-107: applied to its own invoice first, up to what the invoice still owes.
    const [item] = await tx.select().from(arOpenItems).where(eq(arOpenItems.invoiceId, inv!.id)).for('update');
    let applied = '0';
    if (item && item.status === 'OPEN') {
      const outstanding = subtractDecimal(item.amount, item.settledAmount, s);
      applied = compareDecimal(outstanding, cn.grossTotal, s) < 0 ? outstanding : cn.grossTotal;
      if (compareDecimal(applied, '0', s) > 0) await settleItems(tx, session, companyId, { creditNoteId: id }, [{ itemId: item.id, amount: applied }], [item], s);
    }
    const [after] = await tx.update(customerCreditNotes).set({ allocatedAmount: normalizeDecimal(applied, s) }).where(eq(customerCreditNotes.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: CREDIT_NOTE_SOURCE, sourceId: id, eventType: 'CUSTOMER_CREDIT_NOTE_POSTED', ruleId: CUSTOMER_CREDIT_NOTE_RULE, journalId: journal.id });
    await o2cAudit(tx, session, companyId, 'customer_credit_note', id, 'POST', { status: cn.status }, { status: 'POSTED', number, journal: journal.number, gross: cn.grossTotal, appliedToInvoice: applied });
    return creditNoteDto(tx, after!);
  });
}

/** Returned goods (D-108) come off (sign -1) or go back on (sign +1) the order line's delivered and invoiced counters. */
async function moveReturnedGoods(tx: Database, lines: (typeof customerCreditNoteLines.$inferSelect)[], invLines: InvoiceLine[], ol: OrderLine[], sign: 1 | -1) {
  for (const l of lines.filter(x => x.goodsReturned)) {
    const o = ol.find(x => x.id === invLines.find(il => il.id === l.invoiceLineId)!.orderLineId)!;
    const move = (v: string) => (sign < 0 ? subtractDecimal(v, l.quantity, QUANTITY_SCALE) : addDecimal(v, l.quantity, QUANTITY_SCALE));
    o.deliveredQty = move(o.deliveredQty);
    o.invoicedQty = move(o.invoicedQty);
    await tx.update(salesOrderLines).set({ deliveredQty: o.deliveredQty, invoicedQty: o.invoicedQty }).where(eq(salesOrderLines.id, o.id));
  }
}

/** Applies what is left on a posted credit note to the customer's other open invoices, oldest first or as chosen (D-107). */
export async function applyCreditNote(db: Database, session: Session, companyId: string, id: string, input: { mode: 'OLDEST_FIRST' } | { mode: 'MANUAL'; allocations: { openItemId: string; amount: string }[] }) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const cn = await getCreditNote(tx, companyId, id, true);
    if (cn.status !== 'POSTED') throw o2cRefused([`The credit note is ${cn.status.toLowerCase()}; only a posted credit note can be applied`]);
    const available = subtractDecimal(cn.grossTotal, cn.allocatedAmount, s);
    if (compareDecimal(available, '0', s) <= 0) throw o2cRefused(['The credit note is fully applied']);
    const items = await openItemsOf(tx, companyId, cn.customerId, true);
    const open = allocatable(items, s);
    const plan = input.mode === 'OLDEST_FIRST' ? allocateOldestFirst(open, available, s) : input.allocations.map(a => ({ itemId: a.openItemId, amount: normalizeDecimal(a.amount, s) }));
    if (!plan.length) throw o2cRefused(['The customer has no open invoices to apply the credit to']);
    const errors = allocationErrors(plan, open, available, s);
    if (errors.length) throw o2cRefused(errors);
    await settleItems(tx, session, companyId, { creditNoteId: id }, plan, items, s);
    const allocated = addDecimal(cn.allocatedAmount, sumDecimal(plan.map(p => p.amount), s), s);
    const [after] = await tx.update(customerCreditNotes).set({ allocatedAmount: allocated }).where(eq(customerCreditNotes.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'customer_credit_note', id, 'ALLOCATE', { allocatedAmount: cn.allocatedAmount }, { allocatedAmount: allocated, mode: input.mode, allocations: plan });
    return creditNoteDto(tx, after!);
  });
}

/** Reverses a posted credit note (D-110): applications released, returned goods put back on the order, reversal journal posted. */
export async function reverseCreditNote(db: Database, session: Session, companyId: string, id: string, reason: string) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const cn = await getCreditNote(tx, companyId, id, true);
    if (cn.status !== 'POSTED' || !cn.journalId) throw o2cRefused([`The credit note is ${cn.status.toLowerCase()}; only a posted credit note can be reversed`]);
    const [inv] = await tx.select().from(customerInvoices).where(eq(customerInvoices.id, cn.invoiceId));
    const lines = await tx.select().from(customerCreditNoteLines).where(eq(customerCreditNoteLines.creditNoteId, id));
    if (lines.some(l => l.goodsReturned)) {
      const [so] = await tx.select().from(salesOrders).where(eq(salesOrders.id, inv!.orderId));
      if (so!.status !== 'RELEASED') throw o2cRefused([`The returned goods would go back on ${so!.number}, which is ${so!.status.toLowerCase().replace(/_/g, ' ')}`]);
      const invLines = await tx.select().from(customerInvoiceLines).where(eq(customerInvoiceLines.invoiceId, inv!.id));
      const ol = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.orderId, inv!.orderId)).for('update');
      await moveReturnedGoods(tx, lines, invLines, ol, 1);
    }
    const released = await releaseAllocations(tx, { creditNoteId: id }, base.scale);
    const { period, date } = await reversalPeriod(tx, companyId);
    const original = await getJournal(tx, companyId, cn.journalId);
    const reversal = await postReversal(tx, session, companyId, original, period, date, reason);
    const [after] = await tx.update(customerCreditNotes).set({ status: 'REVERSED', reversalJournalId: reversal.id, allocatedAmount: '0' }).where(eq(customerCreditNotes.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: CREDIT_NOTE_SOURCE, sourceId: id, eventType: 'CUSTOMER_CREDIT_NOTE_REVERSED', ruleId: CUSTOMER_CREDIT_NOTE_RULE, journalId: reversal.id });
    await o2cAudit(tx, session, companyId, 'customer_credit_note', id, 'REVERSE', { status: 'POSTED', allocatedAmount: cn.allocatedAmount }, { status: 'REVERSED', journal: reversal.number, released, reason });
    return creditNoteDto(tx, after!);
  });
}

export async function cancelCreditNote(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const cn = await getCreditNote(tx, companyId, id, true);
    if (cn.status !== 'DRAFT') throw o2cRefused([`The credit note is ${cn.status.toLowerCase()}; only a draft can be cancelled`]);
    const [after] = await tx.update(customerCreditNotes).set({ status: 'CANCELLED' }).where(eq(customerCreditNotes.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'customer_credit_note', id, 'CANCEL', { status: cn.status }, { status: 'CANCELLED', reason });
    return creditNoteDto(tx, after!);
  });
}

export async function listCreditNotes(db: Database, companyId: string, filter: { status?: CreditNote['status'] | undefined; invoiceId?: string | undefined }) {
  const rows = await db
    .select()
    .from(customerCreditNotes)
    .where(and(eq(customerCreditNotes.companyId, companyId), filter.status ? eq(customerCreditNotes.status, filter.status) : undefined, filter.invoiceId ? eq(customerCreditNotes.invoiceId, filter.invoiceId) : undefined))
    .orderBy(desc(customerCreditNotes.createdAt))
    .limit(200);
  return Promise.all(rows.map(cn => creditNoteDto(db, cn)));
}

/** Whether an invoice has posted credit notes (it then cannot be reversed: reverse the credit notes first, D-110). */
export async function hasPostedCreditNotes(db: Database, invoiceId: string) {
  const [row] = await db.select({ id: customerCreditNotes.id }).from(customerCreditNotes).where(and(eq(customerCreditNotes.invoiceId, invoiceId), eq(customerCreditNotes.status, 'POSTED'), isNull(customerCreditNotes.reversalJournalId))).limit(1);
  return !!row;
}
