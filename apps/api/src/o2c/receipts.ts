import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { CUSTOMER_RECEIPT_RULE, FX_SETTLEMENT_RULE, addDecimal, ageReceivables, allocateOldestFirst, allocationErrors, carryingForLines, compareDecimal, convertToBase, customerReceiptPostingLines, decimalPlaces, foreignReceiptPostingLines, normalizeDecimal, subtractDecimal, sumDecimal, totalCarrying, type AllocatableItem } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { arOpenItems, bankAccounts, customerCreditNotes, customerInvoices, customerReceipts, customers, financeSettings, glAccounts, journalEntries, receiptAllocations, receivedCheques } from '../db/schema.ts';
import { notFound } from '../errors.ts';
import { getJournal, postReversal, postSystemJournal } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { arSettledBase } from '../db/settledBase.ts';
import { rateInForce } from '../p2p/common.ts';
import { arAccountFor, baseCurrencyOf, currencyScale, findPostingEvent, o2cAudit, o2cRefused, openPeriodFor, recordPostingEvent, reversalPeriod, salesSettingsOf, sodRefused, today, yearOf } from './common.ts';

// Customer receipts, allocation and AR aging (plan T-18c, defaults D-101 to D-105). A receipt is money received from one customer
// into a bank or cash account; it posts once (rule O2C-RCPT-1: Dr bank, Cr AR control) and takes its RCPT number then. Allocation
// settles the customer's open invoice items inside the sub-ledger and posts nothing; what is not allocated stays a credit on the
// customer. Reversing a receipt releases its allocations, so the invoices it settled are open again.

type Receipt = typeof customerReceipts.$inferSelect;
type Account = typeof glAccounts.$inferSelect;
type OpenItem = typeof arOpenItems.$inferSelect;

export const RECEIPT_SOURCE = 'customer_receipt';

export interface ReceiptInput {
  customerId: string;
  receiptDate: string;
  bankAccountCode: string;
  amount: string;
  reference?: string | undefined;
  notes?: string | undefined;
  /** T-19i (D-212): a foreign-currency receipt is allocated in full when it posts, as planned here (oldest first when omitted). */
  allocation?: AllocationInput | undefined;
}

export type AllocationInput = { mode: 'OLDEST_FIRST' } | { mode: 'MANUAL'; allocations: { openItemId: string; amount: string }[] };

export async function getReceipt(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(customerReceipts).where(and(eq(customerReceipts.id, id), eq(customerReceipts.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Customer receipt');
  return row;
}

async function journalNumber(db: Database, id: string | null) {
  if (!id) return null;
  const [row] = await db.select({ number: journalEntries.number }).from(journalEntries).where(eq(journalEntries.id, id));
  return row?.number ?? null;
}

export async function receiptDto(db: Database, r: Receipt) {
  const [customer] = await db.select().from(customers).where(eq(customers.id, r.customerId));
  const [bank] = await db.select().from(glAccounts).where(eq(glAccounts.id, r.bankAccountId));
  const allocations = await db
    .select({ a: receiptAllocations, invoiceNumber: customerInvoices.number })
    .from(receiptAllocations)
    .innerJoin(arOpenItems, eq(arOpenItems.id, receiptAllocations.openItemId))
    .innerJoin(customerInvoices, eq(customerInvoices.id, arOpenItems.invoiceId))
    .where(eq(receiptAllocations.receiptId, r.id))
    .orderBy(asc(receiptAllocations.allocatedAt), asc(arOpenItems.dueDate), asc(customerInvoices.number));
  const base = await baseCurrencyOf(db, r.companyId);
  return {
    id: r.id,
    number: r.number,
    customerId: r.customerId,
    customerName: customer?.name ?? '',
    receiptDate: r.receiptDate,
    bankAccountCode: bank?.code ?? '',
    bankAccountName: bank?.name ?? '',
    currency: r.currency.trim(),
    amount: r.amount,
    /** T-19i (D-208): for a customer kept in a foreign currency, the face amount and rate; `amount` stays the bank leg in base currency and `allocatedAmount` is in the foreign currency. */
    foreignCurrency: r.foreignCurrency?.trim() ?? null,
    foreignAmount: r.foreignAmount,
    exchangeRate: r.exchangeRate,
    allocatedAmount: r.allocatedAmount,
    unallocatedAmount: r.status === 'POSTED' ? subtractDecimal(r.foreignAmount ?? r.amount, r.allocatedAmount, r.foreignAmount ? await currencyScale(db, r.foreignCurrency!) : base.scale) : normalizeDecimal('0', base.scale),
    reference: r.reference,
    notes: r.notes,
    status: r.status,
    journalId: r.journalId,
    journalNumber: await journalNumber(db, r.journalId),
    reversalJournalId: r.reversalJournalId,
    reversalJournalNumber: await journalNumber(db, r.reversalJournalId),
    createdByLabel: r.createdByLabel,
    postedByLabel: r.postedByLabel,
    postedAt: r.postedAt?.toISOString() ?? null,
    allocations: allocations.map(x => ({
      id: x.a.id,
      openItemId: x.a.openItemId,
      invoiceNumber: x.invoiceNumber ?? '',
      amount: x.a.amount,
      baseAmount: x.a.baseAmount,
      allocatedByLabel: x.a.allocatedByLabel,
      allocatedAt: x.a.allocatedAt.toISOString(),
      releasedAt: x.a.releasedAt?.toISOString() ?? null
    }))
  };
}

/** Default D-101: money is received into an active, reconcilable asset posting account of the company, in its base currency (since T-19a, D-137: a cash account or the GL account of an active bank account). */
async function receivingAccount(db: Database, companyId: string, code: string, baseCode: string): Promise<Account> {
  const accounts = await db.select().from(glAccounts).where(eq(glAccounts.companyId, companyId));
  const account = accounts.find(a => a.code === code);
  const where = `Account ${code}`;
  if (!account) throw o2cRefused([`${where} does not exist`]);
  const errors: string[] = [];
  if (!account.isActive) errors.push(`${where} is inactive`);
  if (accounts.some(c => c.parentId === account.id)) errors.push(`${where} is a header account; choose a posting account`);
  // T-19a (D-137): a bank account's GL account (BANK) receives money once it belongs to an active bank account of the company.
  if (account.controlKind === 'BANK') {
    const [bank] = await db.select({ status: bankAccounts.status }).from(bankAccounts).where(and(eq(bankAccounts.glAccountId, account.id), eq(bankAccounts.companyId, companyId)));
    if (bank?.status !== 'ACTIVE') errors.push(`${where} belongs to no active bank account`);
  } else if (account.controlKind) errors.push(`${where} is a control account`);
  if (account.accountClass !== 'ASSET' || !account.isReconcilable) errors.push(`${where} is not a bank or cash account (an active, reconcilable asset account, default D-101)`);
  if (account.currency && account.currency.trim() !== baseCode) errors.push(`${where} is in ${account.currency.trim()}; receipts are in ${baseCode} only`);
  if (errors.length) throw o2cRefused(errors);
  return account;
}

/** The plan of a foreign-currency receipt resolved against the customer's open items: the whole face amount must be allocated (default D-212). */
function foreignPlan(allocation: AllocationInput, items: OpenItem[], face: string, scale: number) {
  const open = allocatable(items, scale);
  const plan = allocation.mode === 'OLDEST_FIRST' ? allocateOldestFirst(open, face, scale) : allocation.allocations.map(a => ({ itemId: a.openItemId, amount: normalizeDecimal(a.amount, scale) }));
  const errors = plan.length ? allocationErrors(plan, open, face, scale) : ['The customer has no open invoices in this currency to allocate to'];
  if (!errors.length && compareDecimal(sumDecimal(plan.map(p => p.amount), scale), face, scale) !== 0) errors.push(`A receipt in a foreign currency is allocated in full to open invoices; ${normalizeDecimal(subtractDecimal(face, sumDecimal(plan.map(p => p.amount), scale), scale), scale)} would be left unallocated (default D-212)`);
  return { plan, errors };
}
const foreignAllocationErrors = (allocation: AllocationInput, items: OpenItem[], face: string, scale: number) => foreignPlan(allocation, items, face, scale).errors;

/** Registers a draft receipt from an active customer. Nothing is posted until someone else posts it (D-101). */
export async function createReceipt(db: Database, session: Session, companyId: string, input: ReceiptInput) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const [customer] = await tx.select().from(customers).where(and(eq(customers.id, input.customerId), eq(customers.companyId, companyId)));
    if (!customer) throw notFound('Customer');
    const currency = customer.currency.trim();
    const foreign = currency !== base.code;
    const fs = foreign ? await currencyScale(tx, currency) : base.scale;
    const errors: string[] = [];
    if (decimalPlaces(input.amount) > fs) throw o2cRefused([`${currency} amounts have at most ${fs} decimal places`]);
    if (customer.status !== 'ACTIVE') errors.push(`${customer.name} is ${customer.status.toLowerCase()}`);
    if (compareDecimal(input.amount, '0', fs) <= 0) errors.push('The amount must be positive');
    if (foreign && input.receiptDate > today()) errors.push(`A receipt in ${currency} cannot be dated after today; its exchange rate is that of the receipt date (default D-209)`);
    if (errors.length) throw o2cRefused(errors);
    const account = await receivingAccount(tx, companyId, input.bankAccountCode, base.code);
    const face = normalizeDecimal(input.amount, fs);
    const rate = foreign ? await rateInForce(tx, companyId, currency, input.receiptDate, `receiving from ${customer.code}`) : '1';
    const bankLeg = foreign ? convertToBase(face, rate, base.scale) : face;
    if (foreign && compareDecimal(bankLeg, '0', base.scale) <= 0) throw o2cRefused([`${currency} ${face} at ${rate} is less than the smallest ${base.code} unit; nothing would enter the bank`]);
    const allocation = input.allocation ?? { mode: 'OLDEST_FIRST' as const };
    if (foreign) {
      // The plan is checked now and resolved again at posting, when the open items may have changed (D-212).
      const items = await openItemsOf(tx, companyId, customer.id, false);
      const planErrors = foreignAllocationErrors(allocation, items.filter(i => i.currency.trim() === currency), face, fs);
      if (planErrors.length) throw o2cRefused(planErrors);
    }
    const [r] = await tx
      .insert(customerReceipts)
      .values({
        tenantId: session.tenantId,
        companyId,
        customerId: customer.id,
        receiptDate: input.receiptDate,
        bankAccountId: account.id,
        currency: base.code,
        amount: bankLeg,
        ...(foreign ? { foreignCurrency: currency, foreignAmount: face, exchangeRate: rate, plannedAllocations: allocation } : {}),
        reference: input.reference ?? '',
        notes: input.notes ?? '',
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    const dto = await receiptDto(tx, r!);
    await o2cAudit(tx, session, companyId, 'customer_receipt', r!.id, 'CREATE', null, dto);
    return dto;
  });
}

/**
 * Posts a draft receipt exactly once (plan T-26): by someone other than its creator (D-101), in the open period of its date, with
 * its RCPT number allocated in this transaction; the journal is Dr the receiving account, Cr AR control, for the whole amount.
 */
export async function postReceipt(db: Database, session: Session, companyId: string, id: string) {
  const settings = await salesSettingsOf(db, companyId);
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const r = await getReceipt(tx, companyId, id, true);
    if (await findPostingEvent(tx, companyId, RECEIPT_SOURCE, id, 'CUSTOMER_RECEIPT_POSTED')) return receiptDto(tx, r);
    if (r.status !== 'DRAFT') throw o2cRefused([`The receipt is ${r.status.toLowerCase()}`]);
    if (r.createdBy === session.user.id) throw sodRefused('You entered this receipt; another person must post it (default D-101)');
    const period = await openPeriodFor(tx, companyId, r.receiptDate);
    const [bank] = await tx.select().from(glAccounts).where(eq(glAccounts.id, r.bankAccountId));
    await receivingAccount(tx, companyId, bank!.code, base.code);
    const [customer] = await tx.select().from(customers).where(eq(customers.id, r.customerId));
    const number = await allocateNumber(tx, companyId, 'RCPT', yearOf(r.receiptDate));
    const foreignCode = r.foreignCurrency?.trim() ?? null;
    const fs = foreignCode ? await currencyScale(tx, foreignCode) : base.scale;
    let settlement: { itemId: string; amount: string; base: string }[] = [];
    let items: OpenItem[] = [];
    let lines;
    if (foreignCode) {
      // T-19i (D-212): the planned allocation is resolved now against the customer's open items and applied in full in this transaction.
      items = await openItemsOf(tx, companyId, r.customerId, true);
      const resolved = foreignPlan(r.plannedAllocations as AllocationInput, items.filter(i => i.currency.trim() === foreignCode), r.foreignAmount!, fs);
      if (resolved.errors.length) throw o2cRefused(resolved.errors);
      const carrying = await carryingOf(tx, resolved.plan, items, fs, base.scale);
      settlement = resolved.plan.map(p => ({ ...p, base: carrying.find(c => c.itemId === p.itemId)!.carrying }));
      const control = await arAccountFor(tx, companyId, foreignCode);
      const [fin] = await tx.select({ fx: financeSettings.fxGainLossAccountId }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
      if (!fin) throw o2cRefused(['Set the FX gain or loss account in the finance settings before receiving in a foreign currency (default D-210)']);
      const [fxAccount] = await tx.select({ code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.id, fin.fx));
      lines = foreignReceiptPostingLines({ bankAccountCode: bank!.code, controlAccountCode: control.code, fxAccountCode: fxAccount!.code, currency: foreignCode, foreignAmount: r.foreignAmount!, carrying: totalCarrying(carrying, base.scale), bankBase: r.amount, reference: number, party: customer!.name }, fs, base.scale);
    } else lines = customerReceiptPostingLines({ bankAccountCode: bank!.code, arAccountCode: settings.arAccountCode, amount: r.amount, reference: number, customer: customer!.name }, base.scale);
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'RECEIPT', date: r.receiptDate, period, reference: number, narration: `Customer receipt ${number} from ${customer!.name}${r.reference ? `, ${r.reference}` : ''}` },
      lines,
      'POST',
      { source: RECEIPT_SOURCE, number, rule: foreignCode ? FX_SETTLEMENT_RULE : CUSTOMER_RECEIPT_RULE }
    );
    let [after] = await tx
      .update(customerReceipts)
      .set({ status: 'POSTED', number, journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(customerReceipts.id, id))
      .returning();
    if (foreignCode) {
      await settleItems(tx, session, companyId, { receiptId: id }, settlement, items, fs);
      [after] = await tx.update(customerReceipts).set({ allocatedAmount: r.foreignAmount! }).where(eq(customerReceipts.id, id)).returning();
    }
    await recordPostingEvent(tx, session, companyId, { sourceType: RECEIPT_SOURCE, sourceId: id, eventType: 'CUSTOMER_RECEIPT_POSTED', ruleId: foreignCode ? FX_SETTLEMENT_RULE : CUSTOMER_RECEIPT_RULE, journalId: journal.id });
    await o2cAudit(tx, session, companyId, 'customer_receipt', id, 'POST', { status: r.status }, { status: 'POSTED', number, journal: journal.number, amount: r.amount });
    return receiptDto(tx, after!);
  });
}

export async function openItemsOf(db: Database, companyId: string, customerId: string, lock: boolean) {
  const query = db
    .select()
    .from(arOpenItems)
    .where(and(eq(arOpenItems.companyId, companyId), eq(arOpenItems.customerId, customerId), eq(arOpenItems.status, 'OPEN')))
    .orderBy(asc(arOpenItems.dueDate));
  return lock ? query.for('update') : query;
}

export const allocatable = (items: (typeof arOpenItems.$inferSelect)[], scale: number): AllocatableItem[] =>
  items.map(i => ({ id: i.id, dueDate: i.dueDate, documentDate: i.documentDate, outstanding: subtractDecimal(i.amount, i.settledAmount, scale) }));

/**
 * Allocates what is still unallocated on a posted receipt to the customer's open invoices (D-103): oldest first as suggested, or
 * as the user chose. Each item is settled up to its outstanding balance and closes when fully settled. Nothing is posted.
 */
export async function allocateReceipt(db: Database, session: Session, companyId: string, id: string, input: AllocationInput) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const r = await getReceipt(tx, companyId, id, true);
    if (r.status !== 'POSTED') throw o2cRefused([`The receipt is ${r.status.toLowerCase()}; only a posted receipt can be allocated`]);
    if (r.foreignAmount) throw o2cRefused(['A receipt in a foreign currency is allocated in full when it posts (default D-212)']);
    const available = subtractDecimal(r.amount, r.allocatedAmount, s);
    if (compareDecimal(available, '0', s) <= 0) throw o2cRefused(['The receipt is fully allocated']);
    const items = await openItemsOf(tx, companyId, r.customerId, true);
    const open = allocatable(items, s);
    const plan = input.mode === 'OLDEST_FIRST' ? allocateOldestFirst(open, available, s) : input.allocations.map(a => ({ itemId: a.openItemId, amount: normalizeDecimal(a.amount, s) }));
    if (!plan.length) throw o2cRefused(['The customer has no open invoices to allocate to']);
    const errors = allocationErrors(plan, open, available, s);
    if (errors.length) throw o2cRefused(errors);
    await settleItems(tx, session, companyId, { receiptId: id }, plan, items, s);
    const allocated = addDecimal(r.allocatedAmount, sumDecimal(plan.map(p => p.amount), s), s);
    const [after] = await tx.update(customerReceipts).set({ allocatedAmount: allocated }).where(eq(customerReceipts.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'customer_receipt', id, 'ALLOCATE', { allocatedAmount: r.allocatedAmount }, { allocatedAmount: allocated, mode: input.mode, allocations: plan });
    return receiptDto(tx, after!);
  });
}

/** The base carrying amount each planned allocation of a foreign receipt releases (T-19i, D-211). */
async function carryingOf(tx: Database, plan: { itemId: string; amount: string }[], items: OpenItem[], scale: number, baseScale: number) {
  const ids = plan.map(p => p.itemId);
  const prior = ids.length
    ? await tx
        .select({ openItemId: receiptAllocations.openItemId, total: sql<string>`coalesce(sum(coalesce(${receiptAllocations.baseAmount}, ${receiptAllocations.amount})), 0)::text` })
        .from(receiptAllocations)
        .where(and(inArray(receiptAllocations.openItemId, ids), isNull(receiptAllocations.releasedAt)))
        .groupBy(receiptAllocations.openItemId)
    : [];
  return carryingForLines(
    plan.map(p => {
      const item = items.find(i => i.id === p.itemId)!;
      return { itemId: p.itemId, itemAmount: item.amount, itemBase: item.baseAmount, settledAmount: item.settledAmount, settledBase: prior.find(x => x.openItemId === p.itemId)?.total ?? '0', portion: p.amount };
    }),
    scale,
    baseScale
  );
}

export type SettlementSource = { receiptId: string } | { creditNoteId: string };

/** Records allocations from a posted receipt or credit note and settles the items; an item closes when fully settled. */
export async function settleItems(tx: Database, session: Session, companyId: string, source: SettlementSource, plan: { itemId: string; amount: string; base?: string }[], items: OpenItem[], scale: number) {
  await tx.insert(receiptAllocations).values(plan.map(p => ({ tenantId: session.tenantId, companyId, ...source, openItemId: p.itemId, amount: p.amount, baseAmount: p.base ?? p.amount, allocatedBy: session.user.id, allocatedByLabel: session.actorLabel })));
  for (const p of plan) {
    const item = items.find(i => i.id === p.itemId)!;
    const settled = addDecimal(item.settledAmount, p.amount, scale);
    await tx.update(arOpenItems).set({ settledAmount: settled, status: compareDecimal(settled, item.amount, scale) === 0 ? 'CLOSED' : 'OPEN' }).where(eq(arOpenItems.id, item.id));
  }
}

/** Releases every allocation still in force from a receipt or credit note and reopens what it settled (D-105). Returns the total. */
export async function releaseAllocations(tx: Database, source: SettlementSource, scale: number) {
  const bySource = 'receiptId' in source ? eq(receiptAllocations.receiptId, source.receiptId) : eq(receiptAllocations.creditNoteId, source.creditNoteId);
  const active = await tx.select().from(receiptAllocations).where(and(bySource, isNull(receiptAllocations.releasedAt))).for('update');
  if (!active.length) return '0';
  await tx.update(receiptAllocations).set({ releasedAt: new Date() }).where(inArray(receiptAllocations.id, active.map(a => a.id)));
  const items = await tx.select().from(arOpenItems).where(inArray(arOpenItems.id, [...new Set(active.map(a => a.openItemId))])).for('update');
  for (const item of items) {
    const released = sumDecimal(active.filter(a => a.openItemId === item.id).map(a => a.amount), scale);
    await tx.update(arOpenItems).set({ settledAmount: subtractDecimal(item.settledAmount, released, scale), status: 'OPEN' }).where(eq(arOpenItems.id, item.id));
  }
  return sumDecimal(active.map(a => a.amount), scale);
}

/** Reverses a posted receipt (D-105): its allocations are released, then an equal and opposite journal is posted. */
export async function reverseReceipt(db: Database, session: Session, companyId: string, id: string, reason: string, opts: { bouncedCheque?: boolean } = {}) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const r = await getReceipt(tx, companyId, id, true);
    if (r.status !== 'POSTED' || !r.journalId) throw o2cRefused([`The receipt is ${r.status.toLowerCase()}; only a posted receipt can be reversed`]);
    const released = await releaseAllocations(tx, { receiptId: id }, r.foreignCurrency ? await currencyScale(tx, r.foreignCurrency) : base.scale);
    const { period, date } = await reversalPeriod(tx, companyId);
    const original = await getJournal(tx, companyId, r.journalId);
    const reversal = await postReversal(tx, session, companyId, original, period, date, reason, opts);
    const [after] = await tx.update(customerReceipts).set({ status: 'REVERSED', reversalJournalId: reversal.id, allocatedAmount: '0' }).where(eq(customerReceipts.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: RECEIPT_SOURCE, sourceId: id, eventType: 'CUSTOMER_RECEIPT_REVERSED', ruleId: CUSTOMER_RECEIPT_RULE, journalId: reversal.id });
    await o2cAudit(tx, session, companyId, 'customer_receipt', id, 'REVERSE', { status: 'POSTED', allocatedAmount: r.allocatedAmount }, { status: 'REVERSED', journal: reversal.number, released, reason });
    return receiptDto(tx, after!);
  });
}

export async function cancelReceipt(db: Database, session: Session, companyId: string, id: string, reason: string, opts: { bouncedCheque?: boolean } = {}) {
  return db.transaction(async tx => {
    const r = await getReceipt(tx, companyId, id, true);
    if (r.status !== 'DRAFT') throw o2cRefused([`The receipt is ${r.status.toLowerCase()}; only a draft can be cancelled`]);
    const [after] = await tx.update(customerReceipts).set({ status: 'CANCELLED' }).where(eq(customerReceipts.id, id)).returning();
    // T-19f (D-179): cancelling the draft receipt of a deposited cheque puts the cheque back to HELD (unless it is bouncing).
    const [cheque] = await tx.select().from(receivedCheques).where(and(eq(receivedCheques.receiptId, id), eq(receivedCheques.status, 'DEPOSITED'))).for('update');
    if (cheque && !opts.bouncedCheque) {
      await tx
        .update(receivedCheques)
        .set({ status: 'HELD', receiptId: null, depositBankAccountId: null, depositedBy: null, depositedByLabel: null, depositedAt: null })
        .where(eq(receivedCheques.id, cheque.id));
      await o2cAudit(tx, session, companyId, 'received_cheque', cheque.id, 'UNDEPOSIT', { status: 'DEPOSITED' }, { status: 'HELD', reason });
    }
    await o2cAudit(tx, session, companyId, 'customer_receipt', id, 'CANCEL', { status: r.status }, { status: 'CANCELLED', reason });
    return receiptDto(tx, after!);
  });
}

export async function listReceipts(db: Database, companyId: string, filter: { status?: Receipt['status'] | undefined; customerId?: string | undefined }) {
  const rows = await db
    .select()
    .from(customerReceipts)
    .where(and(eq(customerReceipts.companyId, companyId), filter.status ? eq(customerReceipts.status, filter.status) : undefined, filter.customerId ? eq(customerReceipts.customerId, filter.customerId) : undefined))
    .orderBy(desc(customerReceipts.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => receiptDto(db, r)));
}

/** Unallocated cash on posted receipts and unapplied credit notes, by customer: a credit the customer holds until allocated (D-102, D-107). */
export async function unappliedCash(db: Database, companyId: string, scale: number) {
  const rows = await db
    .select({ customerId: customers.id, customerName: customers.name, amount: sql<string>`(coalesce(${customerReceipts.foreignAmount}, ${customerReceipts.amount}) - ${customerReceipts.allocatedAmount})::text` })
    .from(customerReceipts)
    .innerJoin(customers, eq(customers.id, customerReceipts.customerId))
    .where(and(eq(customerReceipts.companyId, companyId), eq(customerReceipts.status, 'POSTED'), sql`coalesce(${customerReceipts.foreignAmount}, ${customerReceipts.amount}) > ${customerReceipts.allocatedAmount}`));
  // Posted credit notes not fully applied are a customer credit as well (T-18d, D-107).
  const notes = await db
    .select({ customerId: customers.id, customerName: customers.name, amount: sql<string>`(${customerCreditNotes.grossTotal} - ${customerCreditNotes.allocatedAmount})::text` })
    .from(customerCreditNotes)
    .innerJoin(customers, eq(customers.id, customerCreditNotes.customerId))
    .where(and(eq(customerCreditNotes.companyId, companyId), eq(customerCreditNotes.status, 'POSTED'), gt(customerCreditNotes.grossTotal, customerCreditNotes.allocatedAmount)));
  return [...rows, ...notes].map(r => ({ ...r, amount: normalizeDecimal(r.amount, scale) }));
}

/** AR aging on a date (default D-104): computed from the open items and unallocated receipts, never stored. */
export async function receivablesAging(db: Database, companyId: string, asOf: string | undefined) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  const rows = await db
    .select({ item: arOpenItems, customerName: customers.name, settledBase: arSettledBase })
    .from(arOpenItems)
    .innerJoin(customers, eq(customers.id, arOpenItems.customerId))
    .where(and(eq(arOpenItems.companyId, companyId), eq(arOpenItems.status, 'OPEN')));
  // T-18h: items in a foreign currency are aged at their booked base amount less what receipts released of it (T-19i, D-211).
  const items = rows.map(r => ({ customerId: r.item.customerId, customerName: r.customerName, dueDate: r.item.dueDate, outstanding: subtractDecimal(r.item.baseAmount, r.settledBase, s) }));
  return { currency: base.code, ...ageReceivables(items, await unappliedCash(db, companyId, s), asOf ?? today(), s) };
}
