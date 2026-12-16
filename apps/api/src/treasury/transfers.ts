import { and, desc, eq } from 'drizzle-orm';
import { BANK_TRANSFER_RULE, compareDecimal, decideApproval, normalizeDecimal, signatoryErrors, TRANSFER_APPROVAL_TYPE, transferErrors, transferPostingLines } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { approvalRequests, bankAccountSignatories, bankAccounts, bankTransfers, glAccounts, pettyCashFunds } from '../db/schema.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import { getJournal, postReversal, postSystemJournal } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, findPostingEvent, openPeriodFor, recordPostingEvent, reversalPeriod, sodRefused, treasuryAudit, treasuryRefused, yearOf } from './common.ts';

// Transfers between the company's own bank and cash accounts (plan T-19d, default D-159). Money leaves the source account, so a
// transfer follows the payment rule: entered (transfer.enter), approved once within limit by someone else (payment.approve) and
// released by a third person who is an active signatory of the SOURCE account within limit. Release posts it once (rule TR-XFER-1:
// Dr destination, Cr source) with its XFER number. Reversal posts the opposite journal through the transfer.

type Transfer = typeof bankTransfers.$inferSelect;
type Account = typeof bankAccounts.$inferSelect;

export const TRANSFER_SOURCE = 'bank_transfer';
const OPEN_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED'] as const;

export interface TransferInput {
  fromAccountId: string;
  toAccountId: string;
  transferDate: string;
  amount: string;
  reference?: string | undefined;
  notes?: string | undefined;
}

async function accountsOf(db: Database, companyId: string, ids: string[]) {
  const rows = await db.select().from(bankAccounts).where(eq(bankAccounts.companyId, companyId));
  return ids.map(id => rows.find(r => r.id === id));
}

const asTransferAccount = (a: Account) => ({ id: a.id, code: a.code, kind: a.kind, currency: a.currency, status: a.status, companyId: a.companyId });

export async function transferDto(db: Database, t: Transfer) {
  const [from, to] = await accountsOf(db, t.companyId, [t.fromAccountId, t.toAccountId]);
  return {
    id: t.id,
    number: t.number,
    fromAccountId: t.fromAccountId,
    fromAccountCode: from?.code ?? '',
    fromAccountName: from?.name ?? '',
    toAccountId: t.toAccountId,
    toAccountCode: to?.code ?? '',
    toAccountName: to?.name ?? '',
    transferDate: t.transferDate,
    currency: t.currency.trim(),
    amount: t.amount,
    reference: t.reference,
    notes: t.notes,
    pettyCashFundId: t.pettyCashFundId,
    status: t.status,
    createdBy: t.createdBy,
    createdByLabel: t.createdByLabel,
    approvedByLabel: t.approvedByLabel,
    postedByLabel: t.postedByLabel,
    postedAt: t.postedAt?.toISOString() ?? null,
    journalId: t.journalId,
    reversalJournalId: t.reversalJournalId,
    reason: t.reason,
    createdAt: t.createdAt.toISOString()
  };
}

export async function getTransfer(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(bankTransfers).where(and(eq(bankTransfers.id, id), eq(bankTransfers.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Bank transfer');
  return row;
}

export const getTransferDto = async (db: Database, companyId: string, id: string) => transferDto(db, await getTransfer(db, companyId, id));

export async function listTransfers(db: Database, companyId: string, filter: { status?: Transfer['status'] | undefined }) {
  const rows = await db
    .select()
    .from(bankTransfers)
    .where(and(eq(bankTransfers.companyId, companyId), filter.status ? eq(bankTransfers.status, filter.status) : undefined))
    .orderBy(desc(bankTransfers.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => transferDto(db, r)));
}

/** Enters a draft transfer (D-159): two different active accounts of the company in the base currency, a positive amount. */
export async function createTransfer(db: Database, session: Session, companyId: string, input: TransferInput) {
  return db.transaction(async tx => insertTransfer(tx, session, companyId, input));
}

/**
 * Inserts a draft transfer inside the caller's transaction. `pettyCashFundId` marks a replenishment of that fund (T-19e, D-172); it is
 * set only by the petty cash service, never from the transfer route.
 */
export async function insertTransfer(tx: Database, session: Session, companyId: string, input: TransferInput, pettyCashFundId: string | null = null) {
  const base = await baseCurrencyOf(tx, companyId);
  const [from, to] = await accountsOf(tx, companyId, [input.fromAccountId, input.toAccountId]);
  if (!from || !to) throw notFound('Bank account');
  const amount = normalizeDecimal(input.amount, base.scale);
  const errors = transferErrors(asTransferAccount(from), asTransferAccount(to), amount, base.code, base.scale);
  if (!pettyCashFundId) {
    const [fund] = await tx.select({ code: pettyCashFunds.code }).from(pettyCashFunds).where(and(eq(pettyCashFunds.bankAccountId, to.id), eq(pettyCashFunds.status, 'ACTIVE')));
    if (fund) errors.push(`${to.code} carries petty cash fund ${fund.code}; money goes into it only by a replenishment of the fund (default D-175)`);
  }
  if (errors.length) throw treasuryRefused(errors);
  const [t] = await tx
    .insert(bankTransfers)
    .values({
      tenantId: session.tenantId,
      companyId,
      fromAccountId: from.id,
      toAccountId: to.id,
      transferDate: input.transferDate,
      currency: base.code,
      amount,
      reference: input.reference ?? '',
      notes: input.notes ?? '',
      pettyCashFundId,
      createdBy: session.user.id,
      createdByLabel: session.actorLabel
    })
    .returning();
  const dto = await transferDto(tx, t!);
  await treasuryAudit(tx, session, companyId, 'bank_transfer', t!.id, 'CREATE', null, dto);
  return dto;
}

/** Sends a draft for approval: one request on its amount in the base currency. Only its creator submits it. */
export async function submitTransfer(db: Database, session: Session, companyId: string, id: string) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const t = await getTransfer(tx, companyId, id, true);
    if (t.status !== 'DRAFT') throw treasuryRefused([`The transfer is ${t.status.toLowerCase()}; only a draft can be submitted`]);
    if (t.createdBy !== session.user.id) throw forbidden('not_creator', `Only ${t.createdByLabel}, who entered this transfer, can submit it`);
    const [from, to] = await accountsOf(tx, companyId, [t.fromAccountId, t.toAccountId]);
    const [request] = await tx
      .insert(approvalRequests)
      .values({ tenantId: session.tenantId, companyId, documentType: TRANSFER_APPROVAL_TYPE, documentId: t.id, description: `Transfer from ${from?.code ?? ''} to ${to?.code ?? ''}`, amount: t.amount, currency: base.code, requestedBy: session.user.id })
      .returning();
    const [after] = await tx.update(bankTransfers).set({ status: 'SUBMITTED', approvalRequestId: request!.id }).where(eq(bankTransfers.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'bank_transfer', id, 'SUBMIT', { status: t.status }, { status: 'SUBMITTED', approvalRequestId: request!.id, amount: t.amount });
    return transferDto(tx, after!);
  });
}

/** One approval by a payment.approve holder other than the creator, with APPROVE and within their limit. Rejection returns it to draft. */
export async function decideTransfer(db: Database, session: Session, companyId: string, id: string, approve: boolean, note: string | undefined) {
  return db.transaction(async tx => {
    const t = await getTransfer(tx, companyId, id, true);
    if (t.status !== 'SUBMITTED' || !t.approvalRequestId) throw treasuryRefused([`The transfer is ${t.status.toLowerCase()}; it is not waiting for approval`]);
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, t.approvalRequestId)).for('update');
    if (!request || request.status !== 'PENDING') throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
    const base = await baseCurrencyOf(tx, companyId);
    if (request.currency.trim() !== base.code) throw new AppError(422, 'approval_currency_unsupported', `Approval limits are in ${base.code}; this transfer is in ${request.currency}`);
    if (compareDecimal(request.amount, t.amount) !== 0) throw treasuryRefused([`The approval request is for ${request.amount}, but the transfer is for ${t.amount}`]);
    const decision = decideApproval(session.principal!, { id: request.id, companyId, type: TRANSFER_APPROVAL_TYPE, amount: t.amount, createdBy: t.createdBy });
    if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), decision.message);
    await tx.update(approvalRequests).set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null }).where(eq(approvalRequests.id, request.id));
    const [after] = await tx
      .update(bankTransfers)
      .set(approve ? { status: 'APPROVED', approvedBy: session.user.id, approvedByLabel: session.actorLabel } : { status: 'DRAFT', approvalRequestId: null })
      .where(eq(bankTransfers.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'approval_request', request.id, approve ? 'APPROVE' : 'REJECT', { status: 'PENDING' }, { status: approve ? 'APPROVED' : 'REJECTED', decisionNote: note ?? null });
    await treasuryAudit(tx, session, companyId, 'bank_transfer', id, approve ? 'APPROVE' : 'REJECT', { status: t.status }, { status: after!.status, note: note ?? null });
    return transferDto(tx, after!);
  });
}

/**
 * Releases an approved transfer (D-159): by someone who neither entered nor approved it and is an active signatory of the source
 * account on the transfer date within their signing limit. The XFER number is allocated and the journal posted once (Dr destination,
 * Cr source) in the open period of the transfer date.
 */
export async function releaseTransfer(db: Database, session: Session, companyId: string, id: string) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const t = await getTransfer(tx, companyId, id, true);
    if (await findPostingEvent(tx, companyId, TRANSFER_SOURCE, id, 'BANK_TRANSFER_POSTED')) return transferDto(tx, t);
    if (t.status !== 'APPROVED') throw treasuryRefused([`The transfer is ${t.status.toLowerCase()}; only an approved transfer can be released`]);
    if (t.createdBy === session.user.id) throw sodRefused('You entered this transfer; a signatory of the source account who neither entered nor approved it must release it (default D-159)');
    if (t.approvedBy === session.user.id) throw sodRefused('You approved this transfer; a signatory of the source account who neither entered nor approved it must release it (default D-159)');
    const [from, to] = await accountsOf(tx, companyId, [t.fromAccountId, t.toAccountId]);
    const errors = transferErrors(asTransferAccount(from!), asTransferAccount(to!), t.amount, base.code, s);
    if (errors.length) throw treasuryRefused(errors);
    const signatories = await tx.select().from(bankAccountSignatories).where(eq(bankAccountSignatories.bankAccountId, from!.id));
    const signErrors = signatoryErrors(signatories.map(x => ({ userId: x.userId, isActive: x.isActive, validFrom: x.validFrom, validTo: x.validTo, limit: x.signingLimit })), session.user.id, t.amount, t.transferDate, s);
    if (signErrors.length) throw forbidden('not_signatory', `${signErrors.join('; ')} (source account ${from!.code})`);
    const period = await openPeriodFor(tx, companyId, t.transferDate);
    const gls = await tx.select({ id: glAccounts.id, code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.companyId, companyId));
    const glOf = (a: Account) => gls.find(g => g.id === a.glAccountId)!.code;
    const number = await allocateNumber(tx, companyId, 'XFER', yearOf(t.transferDate));
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'BANK_TRANSFER', date: t.transferDate, period, reference: number, narration: `Transfer ${number} from ${from!.code} to ${to!.code}${t.reference ? `, ${t.reference}` : ''}` },
      transferPostingLines({ fromAccountCode: glOf(from!), toAccountCode: glOf(to!), amount: t.amount, reference: number, from: from!.code, to: to!.code }, s),
      'POST',
      { source: TRANSFER_SOURCE, number, rule: BANK_TRANSFER_RULE }
    );
    const [after] = await tx
      .update(bankTransfers)
      .set({ status: 'POSTED', number, journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(bankTransfers.id, id))
      .returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: TRANSFER_SOURCE, sourceId: id, eventType: 'BANK_TRANSFER_POSTED', ruleId: BANK_TRANSFER_RULE, journalId: journal.id });
    await treasuryAudit(tx, session, companyId, 'bank_transfer', id, 'POST', { status: t.status }, { status: 'POSTED', number, journal: journal.number, amount: t.amount, from: from!.code, to: to!.code });
    return transferDto(tx, after!);
  });
}

/** Reverses a released transfer: the opposite journal, once (refused while its bank lines are matched on a statement, D-144). */
export async function reverseTransfer(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const t = await getTransfer(tx, companyId, id, true);
    if (t.status !== 'POSTED' || !t.journalId) throw treasuryRefused([`The transfer is ${t.status.toLowerCase()}; only a released transfer can be reversed`]);
    const { period, date } = await reversalPeriod(tx, companyId);
    const reversal = await postReversal(tx, session, companyId, await getJournal(tx, companyId, t.journalId), period, date, reason);
    const [after] = await tx.update(bankTransfers).set({ status: 'REVERSED', reversalJournalId: reversal.id, reason }).where(eq(bankTransfers.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: TRANSFER_SOURCE, sourceId: id, eventType: 'BANK_TRANSFER_REVERSED', ruleId: BANK_TRANSFER_RULE, journalId: reversal.id });
    await treasuryAudit(tx, session, companyId, 'bank_transfer', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', journal: reversal.number, reason });
    return transferDto(tx, after!);
  });
}

/** Cancels a transfer not yet released: its creator, or a payment.approve holder. An open request goes with it. */
export async function cancelTransfer(db: Database, session: Session, companyId: string, id: string, reason: string, mayCancelOthers: boolean) {
  return db.transaction(async tx => {
    const t = await getTransfer(tx, companyId, id, true);
    if (!(OPEN_STATUSES as readonly string[]).includes(t.status)) throw treasuryRefused([`The transfer is ${t.status.toLowerCase()}; only a transfer not yet released can be cancelled (reverse a released one)`]);
    if (t.createdBy !== session.user.id && !mayCancelOthers) throw forbidden('not_creator', `Only ${t.createdByLabel}, who entered this transfer, or a payment approver can cancel it`);
    if (t.approvalRequestId) {
      await tx.update(approvalRequests).set({ status: 'CANCELLED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: reason }).where(and(eq(approvalRequests.id, t.approvalRequestId), eq(approvalRequests.status, 'PENDING')));
    }
    const [after] = await tx.update(bankTransfers).set({ status: 'CANCELLED', reason }).where(eq(bankTransfers.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'bank_transfer', id, 'CANCEL', { status: t.status }, { status: 'CANCELLED', reason });
    return transferDto(tx, after!);
  });
}
