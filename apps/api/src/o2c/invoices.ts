import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { CUSTOMER_INVOICE_RULE, QUANTITY_SCALE, addDecimal, compareDecimal, customerInvoicePostingLines, dueDate, normalizeDecimal, foreignCustomerInvoicePostingLines, salesLineAmounts, subtractDecimal, sumDecimal } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { arOpenItems, customerInvoiceLines, customerInvoices, customers, journalEntries, journalLines, financeSettings, postingEvents, salesOrderLines, taxCodes } from '../db/schema.ts';
import { notFound } from '../errors.ts';
import { getJournal, postReversal, postSystemJournal } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { arAccountFor, arControlAccounts, baseCurrencyOf, currencyScale, documentCurrency, findPostingEvent, lineReferences, o2cAudit, o2cRefused, openPeriodFor, recordPostingEvent, reversalPeriod, salesSettingsOf, taxCodeOn, toBase, yearOf } from './common.ts';
import { assertReleased, getOrder, orderLines } from './orders.ts';
import { CREDIT_NOTE_SOURCE, hasPostedCreditNotes } from './creditNotes.ts';
import { RECEIPT_SOURCE, unappliedCash } from './receipts.ts';
import { arSettledBase } from '../db/settledBase.ts';

// Customer invoices and the AR sub-ledger (plan T-18a, defaults D-89, D-95, D-96, D-98): an invoice is raised against a released
// order, from posted deliveries for goods lines and directly for service lines; it takes the tax code's rate on the invoice date,
// which is its tax and posting date; its number is allocated only when it posts, and it posts once, through the posting layer
// (T-26), under rule O2C-INV-1: Dr AR control, Cr revenue per line, Cr output VAT per tax code.

type Invoice = typeof customerInvoices.$inferSelect;
type OrderLine = typeof salesOrderLines.$inferSelect;

export const INVOICE_SOURCE = 'customer_invoice';

export interface InvoiceInput {
  orderId: string;
  invoiceDate: string;
  notes?: string | undefined;
  lines: { orderLineId: string; quantity: string }[];
}

export async function getInvoice(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(customerInvoices).where(and(eq(customerInvoices.id, id), eq(customerInvoices.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Customer invoice');
  return row;
}

async function journalNumber(db: Database, id: string | null) {
  if (!id) return null;
  const [row] = await db.select({ number: journalEntries.number }).from(journalEntries).where(eq(journalEntries.id, id));
  return row?.number ?? null;
}

export async function invoiceDto(db: Database, inv: Invoice) {
  const lines = await db.select().from(customerInvoiceLines).where(eq(customerInvoiceLines.invoiceId, inv.id)).orderBy(asc(customerInvoiceLines.lineNo));
  const [customer] = await db.select().from(customers).where(eq(customers.id, inv.customerId));
  const so = await getOrder(db, inv.companyId, inv.orderId);
  const refs = await lineReferences(db, inv.companyId);
  return {
    id: inv.id,
    number: inv.number,
    customerId: inv.customerId,
    customerName: customer?.name ?? '',
    orderId: inv.orderId,
    orderNumber: so.number,
    invoiceDate: inv.invoiceDate,
    dueDate: inv.dueDate,
    currency: inv.currency.trim(),
    netTotal: inv.netTotal,
    vatTotal: inv.vatTotal,
    grossTotal: inv.grossTotal,
    exchangeRate: inv.exchangeRate,
    baseGross: inv.baseGross ?? inv.grossTotal,
    notes: inv.notes,
    status: inv.status,
    journalId: inv.journalId,
    journalNumber: await journalNumber(db, inv.journalId),
    reversalJournalId: inv.reversalJournalId,
    reversalJournalNumber: await journalNumber(db, inv.reversalJournalId),
    createdByLabel: inv.createdByLabel,
    postedByLabel: inv.postedByLabel,
    postedAt: inv.postedAt?.toISOString() ?? null,
    lines: lines.map(l => ({
      id: l.id,
      lineNo: l.lineNo,
      orderLineId: l.orderLineId,
      description: l.description,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountPercent: l.discountPercent,
      taxCode: refs.codeOf(l.taxCodeId) ?? '',
      vatRate: l.vatRate,
      netAmount: l.netAmount,
      vatAmount: l.vatAmount
    }))
  };
}

/** What each invoice line may still invoice (D-89): goods up to delivered minus invoiced, services up to ordered minus invoiced. */
function invoiceErrors(input: InvoiceInput['lines'], ol: OrderLine[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  input.forEach((l, i) => {
    const where = `Line ${i + 1}`;
    const o = ol.find(x => x.id === l.orderLineId);
    if (!o) return void errors.push(`${where}: not a line of this sales order`);
    if (seen.has(o.id)) errors.push(`${where}: order line ${o.lineNo} is listed twice`);
    seen.add(o.id);
    if (compareDecimal(l.quantity, '0', QUANTITY_SCALE) <= 0) errors.push(`${where}: the quantity must be positive`);
    const cap = o.lineType === 'GOODS' ? o.deliveredQty : o.quantity;
    const open = subtractDecimal(cap, o.invoicedQty, QUANTITY_SCALE);
    if (compareDecimal(l.quantity, open, QUANTITY_SCALE) > 0) {
      errors.push(o.lineType === 'GOODS' ? `${where}: ${l.quantity} exceeds the ${open} delivered and not yet invoiced on order line ${o.lineNo} (goods are invoiced from posted deliveries, default D-89)` : `${where}: ${l.quantity} exceeds the ${open} not yet invoiced on order line ${o.lineNo}`);
    }
  });
  return errors;
}

/** Registers a draft invoice against a released order, priced as the order with the tax codes in force on the invoice date (D-96). */
export async function createInvoice(db: Database, session: Session, companyId: string, input: InvoiceInput) {
  return db.transaction(async tx => {
    const so = await assertReleased(tx, companyId, input.orderId);
    // D-126: in the order's currency, converted at the rate in force on the invoice (posting) date.
    const base = await documentCurrency(tx, companyId, so.currency, input.invoiceDate, 'invoicing in this currency');
    const ol = await orderLines(tx, so.id);
    const errors = invoiceErrors(input.lines, ol);
    const refs = await lineReferences(tx, companyId);
    const priced = input.lines.map((l, i) => {
      const o = ol.find(x => x.id === l.orderLineId);
      if (!o) return undefined;
      const code = refs.codeOf(o.taxCodeId) ?? '';
      const tax = taxCodeOn(refs.taxes, code, input.invoiceDate, `Line ${i + 1}`, errors);
      const vatRate = tax?.rate ?? '0';
      const amounts = salesLineAmounts({ quantity: l.quantity, unitPrice: o.unitPrice, discountPercent: o.discountPercent, vatRate }, base.scale);
      return { lineNo: i + 1, orderLineId: o.id, description: o.description, quantity: l.quantity, unitPrice: o.unitPrice, discountPercent: o.discountPercent, taxCodeId: tax?.id ?? o.taxCodeId, vatRate, netAmount: amounts.net, vatAmount: amounts.vat };
    });
    if (errors.length) throw o2cRefused(errors);
    const lines = priced.filter((p): p is NonNullable<typeof p> => !!p);
    const net = sumDecimal(lines.map(l => l.netAmount), base.scale);
    const vat = sumDecimal(lines.map(l => l.vatAmount), base.scale);
    const gross = addDecimal(net, vat, base.scale);
    if (compareDecimal(gross, '0', base.scale) <= 0) throw o2cRefused(['The invoice has no value to post']);
    const [customer] = await tx.select().from(customers).where(eq(customers.id, so.customerId));
    const [inv] = await tx
      .insert(customerInvoices)
      .values({
        tenantId: session.tenantId,
        companyId,
        customerId: so.customerId,
        orderId: so.id,
        invoiceDate: input.invoiceDate,
        dueDate: dueDate(input.invoiceDate, customer!.paymentTermsDays),
        currency: base.code,
        exchangeRate: base.rate,
        baseGross: base.foreign ? toBase(gross, base.rate, base.base.scale) : gross,
        netTotal: net,
        vatTotal: vat,
        grossTotal: gross,
        notes: input.notes ?? '',
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    await tx.insert(customerInvoiceLines).values(lines.map(l => ({ ...l, invoiceId: inv!.id, companyId })));
    const dto = await invoiceDto(tx, inv!);
    await o2cAudit(tx, session, companyId, 'customer_invoice', inv!.id, 'CREATE', null, dto);
    return dto;
  });
}

/**
 * Posts a draft invoice exactly once (plan T-26): the period of the invoice date must be open; the number comes from the INV series
 * inside this transaction, so posted numbers have no gaps (D-98); the journal is Dr AR control (gross), Cr revenue per line,
 * Cr output VAT per output account; the order's invoiced counters, the AR open item and the posting event are written with it.
 */
export async function postInvoice(db: Database, session: Session, companyId: string, id: string) {
  const baseCurrency = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const inv = await getInvoice(tx, companyId, id, true);
    const currency = inv.currency.trim();
    const foreign = currency !== baseCurrency.code;
    const base = { code: currency, scale: await currencyScale(tx, currency) };
    const ar = await arAccountFor(tx, companyId, currency);
    if (await findPostingEvent(tx, companyId, INVOICE_SOURCE, id, 'CUSTOMER_INVOICE_POSTED')) return invoiceDto(tx, inv);
    if (inv.status !== 'DRAFT') throw o2cRefused([`The invoice is ${inv.status.toLowerCase()}`]);
    const so = await assertReleased(tx, companyId, inv.orderId, true);
    const period = await openPeriodFor(tx, companyId, inv.invoiceDate);
    const ol = await orderLines(tx, so.id, true);
    const lines = await tx.select().from(customerInvoiceLines).where(eq(customerInvoiceLines.invoiceId, id)).orderBy(asc(customerInvoiceLines.lineNo));
    const errors = invoiceErrors(lines.map(l => ({ orderLineId: l.orderLineId, quantity: l.quantity })), ol);
    if (errors.length) throw o2cRefused(errors);
    const refs = await lineReferences(tx, companyId);
    const code = (accountId: string | null) => refs.codeOf(accountId) ?? undefined;
    const taxes = await tx.select().from(taxCodes).where(inArray(taxCodes.id, [...new Set(lines.map(l => l.taxCodeId))]));
    const vatGroups = new Map<string, string>();
    for (const l of lines) {
      if (compareDecimal(l.vatAmount, '0', base.scale) === 0) continue;
      const tax = taxes.find(t => t.id === l.taxCodeId)!;
      if (!tax.outputAccountId) throw o2cRefused([`Line ${l.lineNo}: tax code ${tax.code} has no output VAT account`]);
      const acc = code(tax.outputAccountId)!;
      vatGroups.set(acc, addDecimal(vatGroups.get(acc) ?? '0', l.vatAmount, base.scale));
    }
    const [customer] = await tx.select().from(customers).where(eq(customers.id, inv.customerId));
    const number = await allocateNumber(tx, companyId, 'INV', yearOf(inv.invoiceDate));
    const common = {
      lines: lines.map(l => {
        const o = ol.find(x => x.id === l.orderLineId)!;
        const cc = code(o.costCenterId);
        const pc = code(o.profitCenterId);
        return { accountCode: code(o.accountId)!, net: l.netAmount, description: `${number} ${l.description}`, ...(cc ? { costCenter: cc } : {}), ...(pc ? { profitCenter: pc } : {}) };
      }),
      vat: [...vatGroups.entries()].map(([accountCode, amount]) => ({ accountCode, amount })),
      arAccountCode: ar.code,
      gross: inv.grossTotal,
      reference: number,
      customer: customer!.name
    };
    let postingLines;
    if (foreign) {
      // D-126: Dr the AR account kept in the currency at the invoice's rate; revenue and VAT converted; rounding to FX gain/loss.
      const [fin] = await tx.select({ fx: financeSettings.fxGainLossAccountId }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
      const fxCode = fin?.fx ? code(fin.fx) : undefined;
      if (!fxCode) throw o2cRefused(['Finance has no exchange gain/loss account; set one before posting invoices in a foreign currency']);
      postingLines = foreignCustomerInvoicePostingLines({ ...common, fxAccountCode: fxCode, currency, rate: inv.exchangeRate }, base.scale, baseCurrency.scale);
    } else {
      postingLines = customerInvoicePostingLines(common, base.scale);
    }
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'AR_INVOICE', date: inv.invoiceDate, period, reference: number, narration: `Customer invoice ${number} to ${customer!.name}, ${so.number}` },
      postingLines,
      'POST',
      { source: INVOICE_SOURCE, number, rule: CUSTOMER_INVOICE_RULE }
    );
    for (const l of lines) {
      const o = ol.find(x => x.id === l.orderLineId)!;
      o.invoicedQty = addDecimal(o.invoicedQty, l.quantity, QUANTITY_SCALE);
      await tx.update(salesOrderLines).set({ invoicedQty: o.invoicedQty }).where(eq(salesOrderLines.id, o.id));
    }
    const [after] = await tx
      .update(customerInvoices)
      .set({ status: 'POSTED', number, journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(customerInvoices.id, id))
      .returning();
    await tx.insert(arOpenItems).values({ tenantId: session.tenantId, companyId, customerId: inv.customerId, invoiceId: id, documentDate: inv.invoiceDate, dueDate: inv.dueDate, currency, amount: inv.grossTotal, baseAmount: inv.baseGross ?? inv.grossTotal });
    await recordPostingEvent(tx, session, companyId, { sourceType: INVOICE_SOURCE, sourceId: id, eventType: 'CUSTOMER_INVOICE_POSTED', ruleId: CUSTOMER_INVOICE_RULE, journalId: journal.id });
    await o2cAudit(tx, session, companyId, 'customer_invoice', id, 'POST', { status: inv.status }, { status: 'POSTED', number, journal: journal.number, currency, gross: inv.grossTotal, rate: inv.exchangeRate, baseGross: inv.baseGross ?? inv.grossTotal, dueDate: inv.dueDate });
    return invoiceDto(tx, after!);
  });
}

/** Reverses a posted, unsettled invoice: equal and opposite journal, the order's invoiced counters restored, AR item reversed. */
export async function reverseInvoice(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const inv = await getInvoice(tx, companyId, id, true);
    if (inv.status !== 'POSTED' || !inv.journalId) throw o2cRefused([`The invoice is ${inv.status.toLowerCase()}; only a posted invoice can be reversed`]);
    const so = await assertReleased(tx, companyId, inv.orderId, true);
    if (await hasPostedCreditNotes(tx, id)) throw o2cRefused([`${inv.number} has posted credit notes; reverse them first (default D-110)`]);
    const [item] = await tx.select().from(arOpenItems).where(eq(arOpenItems.invoiceId, id)).for('update');
    // D-105: a receipt allocated to the invoice must be reversed (or its allocation released) first.
    if (!item || item.status !== 'OPEN' || compareDecimal(item.settledAmount, '0', 3) !== 0) throw o2cRefused([`${inv.number} has receipts allocated to it and cannot be reversed; reverse those receipts first (default D-105)`]);
    const ol = await orderLines(tx, so.id, true);
    const lines = await tx.select().from(customerInvoiceLines).where(eq(customerInvoiceLines.invoiceId, id));
    const { period, date } = await reversalPeriod(tx, companyId);
    const original = await getJournal(tx, companyId, inv.journalId);
    const reversal = await postReversal(tx, session, companyId, original, period, date, reason);
    for (const l of lines) {
      const o = ol.find(x => x.id === l.orderLineId)!;
      o.invoicedQty = subtractDecimal(o.invoicedQty, l.quantity, QUANTITY_SCALE);
      await tx.update(salesOrderLines).set({ invoicedQty: o.invoicedQty }).where(eq(salesOrderLines.id, o.id));
    }
    await tx.update(arOpenItems).set({ status: 'REVERSED' }).where(eq(arOpenItems.id, item.id));
    const [after] = await tx.update(customerInvoices).set({ status: 'REVERSED', reversalJournalId: reversal.id }).where(eq(customerInvoices.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: INVOICE_SOURCE, sourceId: id, eventType: 'CUSTOMER_INVOICE_REVERSED', ruleId: CUSTOMER_INVOICE_RULE, journalId: reversal.id });
    await o2cAudit(tx, session, companyId, 'customer_invoice', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', journal: reversal.number, reason });
    return invoiceDto(tx, after!);
  });
}

export async function cancelInvoice(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const inv = await getInvoice(tx, companyId, id, true);
    if (inv.status !== 'DRAFT') throw o2cRefused([`The invoice is ${inv.status.toLowerCase()}; only a draft can be cancelled`]);
    const [after] = await tx.update(customerInvoices).set({ status: 'CANCELLED' }).where(eq(customerInvoices.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'customer_invoice', id, 'CANCEL', { status: inv.status }, { status: 'CANCELLED', reason });
    return invoiceDto(tx, after!);
  });
}

export async function listInvoices(db: Database, companyId: string, filter: { status?: Invoice['status'] | undefined; orderId?: string | undefined }) {
  const rows = await db
    .select()
    .from(customerInvoices)
    .where(and(eq(customerInvoices.companyId, companyId), filter.status ? eq(customerInvoices.status, filter.status) : undefined, filter.orderId ? eq(customerInvoices.orderId, filter.orderId) : undefined))
    .orderBy(desc(customerInvoices.createdAt))
    .limit(200);
  return Promise.all(rows.map(inv => invoiceDto(db, inv)));
}

export async function listArOpenItems(db: Database, companyId: string, filter: { status?: 'OPEN' | 'CLOSED' | 'REVERSED' | undefined; customerId?: string | undefined }) {
  const rows = await db
    .select({ item: arOpenItems, invoice: customerInvoices, customer: customers, settledBase: arSettledBase })
    .from(arOpenItems)
    .innerJoin(customerInvoices, eq(customerInvoices.id, arOpenItems.invoiceId))
    .innerJoin(customers, eq(customers.id, arOpenItems.customerId))
    .where(and(eq(arOpenItems.companyId, companyId), filter.status ? eq(arOpenItems.status, filter.status) : undefined, filter.customerId ? eq(arOpenItems.customerId, filter.customerId) : undefined))
    .orderBy(asc(arOpenItems.dueDate), asc(customerInvoices.number));
  return rows.map(r => ({
    id: r.item.id,
    invoiceId: r.invoice.id,
    invoiceNumber: r.invoice.number ?? '',
    customerId: r.customer.id,
    customerName: r.customer.name,
    documentDate: r.item.documentDate,
    dueDate: r.item.dueDate,
    currency: r.item.currency.trim(),
    amount: r.item.amount,
    baseAmount: r.item.baseAmount,
    settledAmount: r.item.settledAmount,
    outstanding: subtractDecimal(r.item.amount, r.item.settledAmount, 3),
    settledBase: normalizeDecimal(r.settledBase, 3),
    outstandingBase: subtractDecimal(r.item.baseAmount, r.settledBase, 3),
    status: r.item.status
  }));
}

/**
 * Sub-ledger to ledger reconciliation (ADR 0007 acceptance criterion): what the AR sub-ledger posted to the AR control account
 * equals its open items, less receipts not yet allocated (T-18c) and credit notes not yet applied (T-18d). The account also carries the demo's opening balance, which predates the sub-ledger; it is reported
 * separately, not hidden.
 */
export async function receivablesReconciliation(db: Database, companyId: string) {
  const settings = await salesSettingsOf(db, companyId);
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  // D-128: every AR control account (the configured one and those kept in a foreign currency) is reconciled in the base currency.
  const accounts = await arControlAccounts(db, companyId);
  const accountIds = accounts.map(a => a.id);
  const fromSubLedger = sql`exists (select 1 from ${postingEvents} pe where pe.journal_id = ${journalEntries.id} and pe.source_type in (${INVOICE_SOURCE}, ${RECEIPT_SOURCE}, ${CREDIT_NOTE_SOURCE}))`;
  const balance = async (subLedgerOnly: boolean, ids: string[], foreignAmounts = false) => {
    if (!ids.length) return addDecimal('0', '0', s);
    const amount = foreignAmounts ? sql`${journalLines.debit} - ${journalLines.credit}` : sql`${journalLines.baseDebit} - ${journalLines.baseCredit}`;
    const [row] = await db
      .select({ total: sql<string>`coalesce(sum(${amount}), 0)::text` })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(and(inArray(journalLines.accountId, ids), eq(journalEntries.status, 'POSTED'), subLedgerOnly ? fromSubLedger : undefined));
    return addDecimal(row!.total, '0', s);
  };
  // What customers still owe on open items, less the cash received and not yet allocated (a credit they hold, D-102).
  const [open] = await db.select({ total: sql<string>`coalesce(sum(${arOpenItems.baseAmount} - ${arSettledBase}), 0)::text` }).from(arOpenItems).where(and(eq(arOpenItems.companyId, companyId), eq(arOpenItems.status, 'OPEN')));
  // Receipts not yet allocated and credit notes not yet applied (T-18d) are a credit the customers hold.
  const unapplied = { total: sumDecimal((await unappliedCash(db, companyId, s)).map(u => u.amount), s) };
  const ledger = await balance(false, accountIds);
  const posted = await balance(true, accountIds);
  const unappliedCredit = unapplied.total;
  const items = subtractDecimal(addDecimal(open!.total, '0', s), unappliedCredit, s);
  // Per foreign currency (D-128): what the sub-ledger posted to the account kept in it, in that currency, equals its open items.
  const byCurrency = [];
  for (const a of accounts.filter(x => x.currency && x.currency.trim() !== base.code)) {
    const currency = a.currency!.trim();
    const scale = await currencyScale(db, currency);
    const [o] = await db
      .select({ total: sql<string>`coalesce(sum(${arOpenItems.amount} - ${arOpenItems.settledAmount}), 0)::text`, baseTotal: sql<string>`coalesce(sum(${arOpenItems.baseAmount} - ${arSettledBase}), 0)::text` })
      .from(arOpenItems)
      .where(and(eq(arOpenItems.companyId, companyId), eq(arOpenItems.status, 'OPEN'), eq(arOpenItems.currency, currency)));
    const postedForeign = subtractDecimal(await balance(true, [a.id], true), '0', scale);
    const openForeign = addDecimal(o!.total, '0', scale);
    byCurrency.push({
      currency,
      accountCode: a.code,
      postedBySubLedger: postedForeign,
      openItems: openForeign,
      ledgerBalanceBase: await balance(false, [a.id]),
      openItemsBase: addDecimal(o!.baseTotal, '0', s),
      reconciled: compareDecimal(postedForeign, openForeign, scale) === 0
    });
  }
  return {
    currency: base.code,
    accountCode: settings.arAccountCode,
    accountCodes: accounts.map(a => a.code),
    ledgerBalance: ledger,
    postedBySubLedger: posted,
    balanceBeforeSubLedger: subtractDecimal(ledger, posted, s),
    openItems: items,
    unappliedCash: unappliedCredit,
    difference: subtractDecimal(posted, items, s),
    reconciled: compareDecimal(posted, items, s) === 0 && byCurrency.every(c => c.reconciled),
    byCurrency
  };
}
