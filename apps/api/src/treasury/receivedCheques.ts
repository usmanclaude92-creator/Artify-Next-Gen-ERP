import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { chequesDue, depositErrors, formatChequeNumber, normalizeDecimal, receivedChequeErrors, sumDecimal } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { bankAccounts, bankMatchItems, customerReceipts, customers, glAccounts, issuedCheques, journalLines, receivedCheques, supplierPayments } from '../db/schema.ts';
import { notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { cancelReceipt, createReceipt, reverseReceipt } from '../o2c/receipts.ts';
import { baseCurrencyOf, o2cAudit, o2cRefused, requireBaseCurrencyCustomer, today, yearOf } from '../o2c/common.ts';

// Post-dated cheques received from customers (plan T-19f, ADR 0008 section 27, defaults D-178 to D-183, D-186, D-187). A cheque is
// kept in a register off the ledger until it is deposited on or after its date; the deposit creates one draft customer receipt that
// another person posts (rule O2C-RCPT-1). A deposited cheque is cleared by hand (a statement credit is shown, not taken as
// clearance), or bounces: its receipt is cancelled or reversed (even when matched, D-182) and the customer goes on credit hold. Authorised with the
// receivables actions (receipt.enter, receipt.post); every change is audited in its transaction. OMR only.

type Cheque = typeof receivedCheques.$inferSelect;

export interface ReceivedChequeInput {
  customerId: string;
  drawerBank: string;
  chequeNumber: string;
  amount: string;
  chequeDate: string;
  receivedDate: string;
  notes?: string | undefined;
}

export async function getReceivedCheque(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(receivedCheques).where(and(eq(receivedCheques.id, id), eq(receivedCheques.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Received cheque');
  return row;
}

export async function receivedChequeDto(db: Database, c: Cheque) {
  const [customer] = await db.select({ code: customers.code, name: customers.name }).from(customers).where(eq(customers.id, c.customerId));
  const [bank] = c.depositBankAccountId ? await db.select({ code: bankAccounts.code, name: bankAccounts.name }).from(bankAccounts).where(eq(bankAccounts.id, c.depositBankAccountId)) : [];
  const [receipt] = c.receiptId ? await db.select({ number: customerReceipts.number, status: customerReceipts.status }).from(customerReceipts).where(eq(customerReceipts.id, c.receiptId)) : [];
  // A bank credit for the deposit is shown, not taken as clearance: banks credit a cheque before it clears and return it if it
  // bounces, so clearing stays a decision (T-19f as built, difference 1 from D-180).
  const [credited] =
    c.receiptId && receipt?.status === 'POSTED'
      ? await db
          .select({ id: bankMatchItems.id })
          .from(bankMatchItems)
          .innerJoin(journalLines, eq(journalLines.id, bankMatchItems.journalLineId))
          .innerJoin(customerReceipts, eq(customerReceipts.journalId, journalLines.entryId))
          .where(and(eq(customerReceipts.id, c.receiptId), eq(bankMatchItems.isActive, true)))
          .limit(1)
      : [];
  const [replacement] = c.replacedById ? await db.select({ number: receivedCheques.number }).from(receivedCheques).where(eq(receivedCheques.id, c.replacedById)) : [];
  return {
    id: c.id,
    number: c.number,
    customerId: c.customerId,
    customerCode: customer?.code ?? '',
    customerName: customer?.name ?? '',
    drawerBank: c.drawerBank,
    chequeNumber: c.chequeNumber,
    currency: c.currency.trim(),
    amount: c.amount,
    chequeDate: c.chequeDate,
    receivedDate: c.receivedDate,
    notes: c.notes,
    status: c.status,
    depositBankAccountId: c.depositBankAccountId,
    depositBankAccountCode: bank?.code ?? null,
    depositBankAccountName: bank?.name ?? null,
    receiptId: c.receiptId,
    receiptNumber: receipt?.number ?? null,
    receiptStatus: receipt?.status ?? null,
    creditedOnStatement: !!credited,
    replacedById: c.replacedById,
    replacedByNumber: replacement?.number ?? null,
    bounceDate: c.bounceDate,
    reason: c.reason,
    createdByLabel: c.createdByLabel,
    depositedByLabel: c.depositedByLabel,
    depositedAt: c.depositedAt?.toISOString() ?? null,
    decidedByLabel: c.decidedByLabel,
    decidedAt: c.decidedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString()
  };
}

export async function listReceivedCheques(db: Database, companyId: string, filter: { status?: Cheque['status'] | undefined; customerId?: string | undefined }) {
  const rows = await db
    .select()
    .from(receivedCheques)
    .where(and(eq(receivedCheques.companyId, companyId), filter.status ? eq(receivedCheques.status, filter.status) : undefined, filter.customerId ? eq(receivedCheques.customerId, filter.customerId) : undefined))
    .orderBy(asc(receivedCheques.chequeDate), desc(receivedCheques.createdAt))
    .limit(500);
  return Promise.all(rows.map(r => receivedChequeDto(db, r)));
}

/** The accounts a cheque may be deposited into (D-179): the company's active bank accounts, not cash accounts. */
export async function depositAccounts(db: Database, companyId: string) {
  const rows = await db
    .select({ id: bankAccounts.id, code: bankAccounts.code, name: bankAccounts.name })
    .from(bankAccounts)
    .where(and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.status, 'ACTIVE'), eq(bankAccounts.kind, 'BANK')))
    .orderBy(asc(bankAccounts.code));
  return rows;
}

/** Held cheques by customer (D-178): shown beside the customer's AR, never set off against it. */
export async function heldByCustomer(db: Database, companyId: string) {
  const { scale } = await baseCurrencyOf(db, companyId);
  const rows = await db
    .select({ customerId: receivedCheques.customerId, customerName: customers.name, amount: receivedCheques.amount })
    .from(receivedCheques)
    .innerJoin(customers, eq(customers.id, receivedCheques.customerId))
    .where(and(eq(receivedCheques.companyId, companyId), eq(receivedCheques.status, 'HELD')));
  const byCustomer = new Map<string, { customerId: string; customerName: string; amounts: string[] }>();
  for (const r of rows) {
    const entry = byCustomer.get(r.customerId) ?? { customerId: r.customerId, customerName: r.customerName, amounts: [] };
    entry.amounts.push(r.amount);
    byCustomer.set(r.customerId, entry);
  }
  return [...byCustomer.values()].map(e => ({ customerId: e.customerId, customerName: e.customerName, count: e.amounts.length, amount: sumDecimal(e.amounts, scale) }));
}

/** Records a cheque received from a customer (D-178): off the ledger, with a CHQR number. */
export async function createReceivedCheque(db: Database, session: Session, companyId: string, input: ReceivedChequeInput) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const [customer] = await tx.select().from(customers).where(and(eq(customers.id, input.customerId), eq(customers.companyId, companyId)));
    if (!customer) throw notFound('Customer');
    await requireBaseCurrencyCustomer(tx, companyId, customer, 'Received cheques');
    const errors = receivedChequeErrors(input, today(), base.scale);
    if (customer.status !== 'ACTIVE') errors.push(`${customer.name} is ${customer.status.toLowerCase()}`);
    const [same] = await tx
      .select({ number: receivedCheques.number })
      .from(receivedCheques)
      .where(and(eq(receivedCheques.companyId, companyId), eq(receivedCheques.drawerBank, input.drawerBank.trim()), eq(receivedCheques.chequeNumber, input.chequeNumber.trim())));
    if (same) errors.push(`Cheque ${input.chequeNumber.trim()} on ${input.drawerBank.trim()} is already recorded as ${same.number}`);
    if (errors.length) throw o2cRefused(errors);
    const number = await allocateNumber(tx, companyId, 'CHQR', yearOf(input.receivedDate));
    const [c] = await tx
      .insert(receivedCheques)
      .values({
        tenantId: session.tenantId,
        companyId,
        number,
        customerId: customer.id,
        drawerBank: input.drawerBank.trim(),
        chequeNumber: input.chequeNumber.trim(),
        currency: base.code,
        amount: normalizeDecimal(input.amount, base.scale),
        chequeDate: input.chequeDate,
        receivedDate: input.receivedDate,
        notes: input.notes ?? '',
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    const dto = await receivedChequeDto(tx, c!);
    await o2cAudit(tx, session, companyId, 'received_cheque', c!.id, 'CREATE', null, { number, customer: customer.code, drawerBank: dto.drawerBank, chequeNumber: dto.chequeNumber, amount: dto.amount, chequeDate: dto.chequeDate });
    return dto;
  });
}

/**
 * Deposits a held cheque on or after its date into an active bank account (D-179): one draft customer receipt for the cheque's
 * amount, dated the deposit date, which someone other than the depositor posts.
 */
export async function depositCheque(db: Database, session: Session, companyId: string, id: string, input: { bankAccountId: string; depositDate?: string | undefined }) {
  return db.transaction(async tx => {
    const c = await getReceivedCheque(tx, companyId, id, true);
    const depositDate = input.depositDate ?? today();
    const errors = depositErrors(c, depositDate, today());
    const [account] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.companyId, companyId)));
    if (!account) throw notFound('Bank account');
    if (account.status !== 'ACTIVE') errors.push(`Bank account ${account.code} is closed`);
    if (account.kind !== 'BANK') errors.push(`${account.code} is a cash account; a cheque is deposited into a bank account (default D-179)`);
    if (errors.length) throw o2cRefused(errors);
    const [gl] = await tx.select({ code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.id, account.glAccountId));
    const receipt = await createReceipt(tx, session, companyId, {
      customerId: c.customerId,
      receiptDate: depositDate,
      bankAccountCode: gl!.code,
      amount: c.amount,
      reference: `Cheque ${c.chequeNumber}, ${c.drawerBank}`,
      notes: `Received cheque ${c.number}`
    });
    const [after] = await tx
      .update(receivedCheques)
      .set({ status: 'DEPOSITED', depositBankAccountId: account.id, receiptId: receipt.id, depositedBy: session.user.id, depositedByLabel: session.actorLabel, depositedAt: new Date() })
      .where(eq(receivedCheques.id, id))
      .returning();
    await o2cAudit(tx, session, companyId, 'received_cheque', id, 'DEPOSIT', { status: c.status }, { status: 'DEPOSITED', bankAccount: account.code, receipt: receipt.id, date: depositDate });
    return receivedChequeDto(tx, after!);
  });
}

/** Marks a deposited cheque cleared by hand (D-180): its receipt must be posted. Cleared is final. */
export async function clearCheque(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const c = await getReceivedCheque(tx, companyId, id, true);
    if (c.status !== 'DEPOSITED') throw o2cRefused([`The cheque is ${c.status.toLowerCase()}; only a deposited cheque clears`]);
    const [receipt] = await tx.select({ status: customerReceipts.status }).from(customerReceipts).where(eq(customerReceipts.id, c.receiptId!));
    if (receipt?.status !== 'POSTED') throw o2cRefused(['Post the cheque\'s receipt before marking it cleared (default D-180)']);
    const [after] = await tx.update(receivedCheques).set({ status: 'CLEARED', decidedBy: session.user.id, decidedByLabel: session.actorLabel, decidedAt: new Date() }).where(eq(receivedCheques.id, id)).returning();
    await o2cAudit(tx, session, companyId, 'received_cheque', id, 'CLEAR', { status: c.status }, { status: 'CLEARED' });
    return receivedChequeDto(tx, after!);
  });
}

/**
 * Records that a deposited cheque bounced (D-181, D-182): its draft receipt is cancelled or its posted receipt reversed (allocations
 * released, the reversal dated today in its open period, allowed even when the deposit is matched on a statement), and the customer
 * is put on credit hold. Bank charges are booked separately (T-19d); nothing is charged to the customer.
 */
export async function bounceCheque(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const c = await getReceivedCheque(tx, companyId, id, true);
    if (c.status !== 'DEPOSITED') throw o2cRefused([`The cheque is ${c.status.toLowerCase()}; only a deposited cheque bounces`]);
    if (!reason.trim()) throw o2cRefused(['Say why the cheque bounced']);
    const [receipt] = await tx.select().from(customerReceipts).where(eq(customerReceipts.id, c.receiptId!)).for('update');
    // The cheque is marked first: the database lets a matched receipt be reversed only for a bounced cheque (D-182) and checks at
    // commit that its receipt was cancelled or reversed.
    const [after] = await tx
      .update(receivedCheques)
      .set({ status: 'BOUNCED', bounceDate: today(), reason: reason.trim(), decidedBy: session.user.id, decidedByLabel: session.actorLabel, decidedAt: new Date() })
      .where(eq(receivedCheques.id, id))
      .returning();
    const why = `Cheque ${c.chequeNumber} (${c.number}) bounced: ${reason.trim()}`;
    if (receipt!.status === 'DRAFT') await cancelReceipt(tx, session, companyId, receipt!.id, why, { bouncedCheque: true });
    else if (receipt!.status === 'POSTED') await reverseReceipt(tx, session, companyId, receipt!.id, why, { bouncedCheque: true });
    const [customer] = await tx.select().from(customers).where(eq(customers.id, c.customerId)).for('update');
    if (!customer!.creditHold) {
      const holdReason = `Cheque ${c.chequeNumber} bounced (${c.number})`;
      await tx.update(customers).set({ creditHold: true, creditHoldReason: holdReason, creditChangedBy: session.user.id, creditChangedAt: new Date() }).where(eq(customers.id, customer!.id));
      await o2cAudit(tx, session, companyId, 'customer', customer!.id, 'CREDIT_HOLD', { creditHold: false }, { creditHold: true, creditHoldReason: holdReason });
    }
    await o2cAudit(tx, session, companyId, 'received_cheque', id, 'BOUNCE', { status: c.status }, { status: 'BOUNCED', reason: reason.trim(), receipt: receipt!.number ?? receipt!.id });
    return receivedChequeDto(tx, after!);
  });
}

/** Returns a held cheque to the customer, optionally naming the cheque that replaces it, or cancels one entered in error (D-183). */
export async function closeHeldCheque(db: Database, session: Session, companyId: string, id: string, to: 'RETURNED' | 'CANCELLED', reason: string, replacedById?: string) {
  return db.transaction(async tx => {
    const c = await getReceivedCheque(tx, companyId, id, true);
    if (c.status !== 'HELD') throw o2cRefused([`The cheque is ${c.status.toLowerCase()}; only a held cheque is ${to === 'RETURNED' ? 'returned' : 'cancelled'}`]);
    if (!reason.trim()) throw o2cRefused([`Say why the cheque is ${to === 'RETURNED' ? 'returned' : 'cancelled'}`]);
    if (replacedById) {
      if (to !== 'RETURNED') throw o2cRefused(['Only a returned cheque is replaced']);
      const replacement = await getReceivedCheque(tx, companyId, replacedById);
      if (replacement.id === c.id || replacement.customerId !== c.customerId || replacement.status === 'CANCELLED') throw o2cRefused(['The replacement is another cheque of the same customer that is not cancelled']);
    }
    const [after] = await tx
      .update(receivedCheques)
      .set({ status: to, reason: reason.trim(), replacedById: replacedById ?? null, decidedBy: session.user.id, decidedByLabel: session.actorLabel, decidedAt: new Date() })
      .where(eq(receivedCheques.id, id))
      .returning();
    await o2cAudit(tx, session, companyId, 'received_cheque', id, to === 'RETURNED' ? 'RETURN' : 'CANCEL', { status: c.status }, { status: to, reason: reason.trim(), replacedById: replacedById ?? null });
    return receivedChequeDto(tx, after!);
  });
}

/** Cheques due within the window, computed on request (D-186): held received cheques and post-dated issued cheques. */
export async function chequesDueList(db: Database, companyId: string, days: number) {
  const now = today();
  const held = await db.select().from(receivedCheques).where(and(eq(receivedCheques.companyId, companyId), eq(receivedCheques.status, 'HELD')));
  const heldDtos = await Promise.all(held.map(c => receivedChequeDto(db, c)));
  const issued = await db
    .select({ c: issuedCheques, paymentNumber: supplierPayments.number, paymentStatus: supplierPayments.status, bankCode: bankAccounts.code })
    .from(issuedCheques)
    .innerJoin(supplierPayments, eq(supplierPayments.id, issuedCheques.paymentId))
    .innerJoin(bankAccounts, eq(bankAccounts.id, issuedCheques.bankAccountId))
    .where(and(eq(issuedCheques.companyId, companyId), inArray(issuedCheques.status, ['POST_DATED'])));
  const issuedRows = issued.map(r => ({
    id: r.c.id,
    paymentId: r.c.paymentId,
    number: formatChequeNumber(r.c.chequeNumber),
    bankAccountCode: r.bankCode,
    payee: r.c.payee,
    amount: r.c.amount ?? '0',
    chequeDate: r.c.chequeDate
  }));
  return { today: now, days, received: chequesDue(heldDtos, now, days), issued: chequesDue(issuedRows, now, days) };
}
