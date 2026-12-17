import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { chequeBookErrors, formatChequeNumber } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { bankAccounts, bankMatchItems, chequeBooks, issuedCheques, journalLines, supplierPayments } from '../db/schema.ts';
import { notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { treasuryAudit, treasuryRefused } from './common.ts';

// Cheque books and the cheque register (plan T-19c, default D-152). A cheque payment takes the next number of its bank account's
// active cheque book when it is released; numbers are used in order without gaps; a spoiled leaf is entered void with a reason; an
// issued cheque is voided only by reversing its payment. A cheque counts as presented once its payment's bank line is matched on a
// statement (T-19b). Nothing is printed.

type Book = typeof chequeBooks.$inferSelect;
type Cheque = typeof issuedCheques.$inferSelect;

const bookDto = (b: Book) => ({
  id: b.id,
  bankAccountId: b.bankAccountId,
  firstNumber: formatChequeNumber(b.firstNumber),
  lastNumber: formatChequeNumber(b.lastNumber),
  nextNumber: b.nextNumber > b.lastNumber ? null : formatChequeNumber(b.nextNumber),
  leavesLeft: Math.max(0, b.lastNumber - b.nextNumber + 1),
  status: b.status,
  createdByLabel: b.createdByLabel,
  createdAt: b.createdAt.toISOString()
});

async function activeBook(db: Database, companyId: string, bankAccountId: string, lock: boolean) {
  const query = db.select().from(chequeBooks).where(and(eq(chequeBooks.companyId, companyId), eq(chequeBooks.bankAccountId, bankAccountId), eq(chequeBooks.status, 'ACTIVE')));
  const [book] = lock ? await query.for('update') : await query;
  return book ?? null;
}

/** Takes the next leaf of the book: records the cheque (issued or spoiled), then moves the book on by one (D-152). */
async function takeLeaf(tx: Database, session: Session, book: Book, values: Pick<Cheque, 'paymentId' | 'payee' | 'amount' | 'chequeDate' | 'status' | 'voidReason'>) {
  const [cheque] = await tx
    .insert(issuedCheques)
    .values({ tenantId: book.tenantId, companyId: book.companyId, bankAccountId: book.bankAccountId, chequeBookId: book.id, chequeNumber: book.nextNumber, ...values, createdBy: session.user.id, createdByLabel: session.actorLabel })
    .returning();
  const next = book.nextNumber + 1;
  await tx.update(chequeBooks).set({ nextNumber: next, status: next > book.lastNumber ? 'EXHAUSTED' : 'ACTIVE' }).where(eq(chequeBooks.id, book.id));
  return cheque!;
}

/** Issues the next cheque of the paying account's active book for a released cheque payment (called inside its release). */
export async function issueCheque(tx: Database, session: Session, companyId: string, payment: typeof supplierPayments.$inferSelect, payee: string) {
  // T-19f (D-184): a post-dated cheque handed over before the payment date keeps its leaf; releasing the payment issues it.
  const pdc = await postDatedLeafOf(tx, payment.id, true);
  if (pdc) {
    await tx.update(issuedCheques).set({ status: 'ISSUED' }).where(eq(issuedCheques.id, pdc.id));
    const number = formatChequeNumber(pdc.chequeNumber);
    await treasuryAudit(tx, session, companyId, 'issued_cheque', pdc.id, 'ISSUE', { status: 'POST_DATED' }, { status: 'ISSUED', number, payment: payment.number });
    return { id: pdc.id, number };
  }
  const book = await activeBook(tx, companyId, payment.bankAccountId, true);
  if (!book) throw treasuryRefused(['The paying bank account has no cheque book with leaves left; record one before releasing a cheque payment (default D-152)']);
  const cheque = await takeLeaf(tx, session, book, { paymentId: payment.id, payee, amount: payment.amount, chequeDate: payment.paymentDate, status: 'ISSUED', voidReason: null });
  const number = formatChequeNumber(cheque.chequeNumber);
  await treasuryAudit(tx, session, companyId, 'issued_cheque', cheque.id, 'ISSUE', null, { number, payment: payment.number, payee, amount: payment.amount, date: payment.paymentDate });
  return { id: cheque.id, number };
}

/** The live post-dated leaf of a payment (D-184), if any. */
export async function postDatedLeafOf(tx: Database, paymentId: string, lock = false) {
  const query = tx.select().from(issuedCheques).where(and(eq(issuedCheques.paymentId, paymentId), eq(issuedCheques.status, 'POST_DATED')));
  const [leaf] = lock ? await query.for('update') : await query;
  return leaf ?? null;
}

/** Hands over a post-dated cheque for an approved payment (D-184): the next leaf of the account's book, status POST_DATED. */
export async function issuePostDatedLeaf(tx: Database, session: Session, companyId: string, payment: typeof supplierPayments.$inferSelect, payee: string) {
  const book = await activeBook(tx, companyId, payment.bankAccountId, true);
  if (!book) throw treasuryRefused(['The paying bank account has no cheque book with leaves left; record one first (default D-152)']);
  const cheque = await takeLeaf(tx, session, book, { paymentId: payment.id, payee, amount: payment.amount, chequeDate: payment.paymentDate, status: 'POST_DATED', voidReason: null });
  const number = formatChequeNumber(cheque.chequeNumber);
  await treasuryAudit(tx, session, companyId, 'issued_cheque', cheque.id, 'ISSUE_POST_DATED', null, { number, payee, amount: payment.amount, date: payment.paymentDate });
  return { id: cheque.id, number };
}

/** Voids a post-dated leaf before its payment is released (D-185); the payment stays approved and a new issue takes a new leaf. */
export async function voidPostDatedLeaf(tx: Database, session: Session, companyId: string, paymentId: string, reason: string) {
  const leaf = await postDatedLeafOf(tx, paymentId, true);
  if (!leaf) throw treasuryRefused(['The payment has no post-dated cheque to void']);
  await tx.update(issuedCheques).set({ status: 'VOID', voidReason: reason, voidedBy: session.user.id, voidedByLabel: session.actorLabel, voidedAt: new Date() }).where(eq(issuedCheques.id, leaf.id));
  const number = formatChequeNumber(leaf.chequeNumber);
  await treasuryAudit(tx, session, companyId, 'issued_cheque', leaf.id, 'VOID', { status: 'POST_DATED' }, { status: 'VOID', number, reason });
  return number;
}

/** Voids the issued cheque of a payment that is being reversed (D-152); nothing happens for a transfer. */
export async function voidChequeOfPayment(tx: Database, session: Session, companyId: string, paymentId: string, reason: string) {
  const [cheque] = await tx.select().from(issuedCheques).where(and(eq(issuedCheques.paymentId, paymentId), eq(issuedCheques.status, 'ISSUED'))).for('update');
  if (!cheque) return;
  await tx.update(issuedCheques).set({ status: 'VOID', voidReason: reason, voidedBy: session.user.id, voidedByLabel: session.actorLabel, voidedAt: new Date() }).where(eq(issuedCheques.id, cheque.id));
  await treasuryAudit(tx, session, companyId, 'issued_cheque', cheque.id, 'VOID', { status: 'ISSUED' }, { status: 'VOID', number: formatChequeNumber(cheque.chequeNumber), reason });
}

/** Records a cheque book for an active bank account (bank.manage); the account may have one active book at a time. */
export async function addChequeBook(db: Database, session: Session, companyId: string, bankAccountId: string, input: { firstNumber: number; lastNumber: number }) {
  return db.transaction(async tx => {
    const [account] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.companyId, companyId)));
    if (!account) throw notFound('Bank account');
    const errors = chequeBookErrors(input.firstNumber, input.lastNumber);
    if (account.status !== 'ACTIVE') errors.push(`Bank account ${account.code} is closed`);
    if (account.kind === 'CASH') errors.push(`${account.code} is a cash account; it has no cheque book (default D-163)`);
    if (await activeBook(tx, companyId, bankAccountId, true)) errors.push('The account already has a cheque book with leaves left; use it up first');
    const books = await tx.select().from(chequeBooks).where(eq(chequeBooks.bankAccountId, bankAccountId));
    if (books.some(b => b.firstNumber <= input.lastNumber && b.lastNumber >= input.firstNumber)) errors.push('These cheque numbers overlap another cheque book of the account');
    if (errors.length) throw treasuryRefused(errors);
    const [book] = await tx
      .insert(chequeBooks)
      .values({ tenantId: session.tenantId, companyId, bankAccountId, firstNumber: input.firstNumber, lastNumber: input.lastNumber, nextNumber: input.firstNumber, createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    const dto = bookDto(book!);
    await treasuryAudit(tx, session, companyId, 'cheque_book', book!.id, 'CREATE', null, { bankAccount: account.code, firstNumber: dto.firstNumber, lastNumber: dto.lastNumber });
    return dto;
  });
}

export async function listChequeBooks(db: Database, companyId: string, bankAccountId: string) {
  const rows = await db.select().from(chequeBooks).where(and(eq(chequeBooks.companyId, companyId), eq(chequeBooks.bankAccountId, bankAccountId))).orderBy(asc(chequeBooks.firstNumber));
  return rows.map(bookDto);
}

/** Records the next leaf of a book as spoiled (VOID with a reason); its number is never used again (D-152). */
export async function voidLeaf(db: Database, session: Session, companyId: string, bookId: string, reason: string) {
  return db.transaction(async tx => {
    const [book] = await tx.select().from(chequeBooks).where(and(eq(chequeBooks.id, bookId), eq(chequeBooks.companyId, companyId))).for('update');
    if (!book) throw notFound('Cheque book');
    if (book.status !== 'ACTIVE') throw treasuryRefused(['Every leaf of this cheque book is used']);
    if (!reason.trim()) throw treasuryRefused(['Say why the leaf is spoiled']);
    const cheque = await takeLeaf(tx, session, book, { paymentId: null, payee: '', amount: null, chequeDate: new Date().toISOString().slice(0, 10), status: 'VOID', voidReason: reason.trim() });
    await treasuryAudit(tx, session, companyId, 'issued_cheque', cheque.id, 'SPOIL', null, { number: formatChequeNumber(cheque.chequeNumber), reason: reason.trim() });
    const [after] = await tx.select().from(chequeBooks).where(eq(chequeBooks.id, book.id));
    return bookDto(after!);
  });
}

/** The cheque register of the company, newest first; a cheque is presented once its payment's bank line is matched on a statement. */
export async function listCheques(db: Database, companyId: string, filter: { bankAccountId?: string | undefined; status?: Cheque['status'] | undefined }) {
  const rows = await db
    .select({ c: issuedCheques, paymentNumber: supplierPayments.number, journalId: supplierPayments.journalId, paymentStatus: supplierPayments.status })
    .from(issuedCheques)
    .leftJoin(supplierPayments, eq(supplierPayments.id, issuedCheques.paymentId))
    .where(and(eq(issuedCheques.companyId, companyId), filter.bankAccountId ? eq(issuedCheques.bankAccountId, filter.bankAccountId) : undefined, filter.status ? eq(issuedCheques.status, filter.status) : undefined))
    .orderBy(desc(issuedCheques.chequeNumber))
    .limit(500);
  const journalIds = rows.map(r => r.journalId).filter((x): x is string => !!x);
  const matched = journalIds.length
    ? await db
        .select({ journalId: journalLines.entryId })
        .from(bankMatchItems)
        .innerJoin(journalLines, eq(journalLines.id, bankMatchItems.journalLineId))
        .where(and(inArray(journalLines.entryId, journalIds), eq(bankMatchItems.isActive, true)))
    : [];
  return rows.map(r => ({
    id: r.c.id,
    bankAccountId: r.c.bankAccountId,
    chequeBookId: r.c.chequeBookId,
    number: formatChequeNumber(r.c.chequeNumber),
    paymentId: r.c.paymentId,
    paymentNumber: r.paymentNumber,
    payee: r.c.payee,
    amount: r.c.amount,
    date: r.c.chequeDate,
    status: r.c.status,
    presented: r.c.status === 'ISSUED' && matched.some(m => m.journalId === r.journalId),
    voidReason: r.c.voidReason,
    createdByLabel: r.c.createdByLabel,
    voidedByLabel: r.c.voidedByLabel
  }));
}

/** The cheque numbers of the given journals (for statement matching by cheque number, D-152). */
export async function chequeNumbersOfJournals(db: Database, journalIds: readonly string[]) {
  if (!journalIds.length) return new Map<string, string>();
  const rows = await db
    .select({ journalId: supplierPayments.journalId, number: issuedCheques.chequeNumber })
    .from(issuedCheques)
    .innerJoin(supplierPayments, eq(supplierPayments.id, issuedCheques.paymentId))
    .where(inArray(supplierPayments.journalId, [...journalIds]));
  // A voided post-dated leaf (D-185) and the leaf that replaced it share the payment: the later (higher) number wins.
  rows.sort((a, b) => a.number - b.number);
  return new Map(rows.filter(r => r.journalId).map(r => [r.journalId!, formatChequeNumber(r.number)]));
}
