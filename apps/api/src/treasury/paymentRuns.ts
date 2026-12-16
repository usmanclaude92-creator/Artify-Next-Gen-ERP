import { createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  PAYMENT_APPROVAL_TYPE,
  buildPaymentFile,
  compareDecimal,
  decideApproval,
  paymentFileErrors,
  planPaymentRun,
  signatoryErrors,
  sumDecimal,
  type PaymentFileFormat,
  type PaymentMethod,
  type RunCandidate
} from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { approvalRequests, bankAccountSignatories, bankAccounts, banks, companies, paymentFiles, paymentRuns, supplierBankAccounts, supplierPayments } from '../db/schema.ts';
import { forbidden, notFound } from '../errors.ts';
import { payablesProposal } from '../p2p/payables.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, sodRefused, treasuryAudit, treasuryRefused, yearOf } from './common.ts';
import { cancelPayment, createPayment, decidePayment, listPayments, postPayment, submitPayment } from './payments.ts';

// Payment runs (plan T-19c, defaults D-148 to D-150, D-154, D-155). A run is built from the payment proposal for one bank account,
// payment date and method: one draft supplier payment per picked supplier, each under the T-19a rules. The run only acts on all
// its payments at once: submitted by its creator, approved by someone else within their limit on the run's total (and on each
// payment), released by a signatory who is neither, within the signing limit on the total. All or nothing: one refusal stops the
// action. A released transfer run gives a payment file for download (pain.001 or CSV); nothing is sent to a bank.

type Run = typeof paymentRuns.$inferSelect;

const OPEN_PAYMENT = ['DRAFT', 'SUBMITTED', 'APPROVED'] as const;

export async function getRun(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(paymentRuns).where(and(eq(paymentRuns.id, id), eq(paymentRuns.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Payment run');
  return row;
}

async function runPayments(db: Database, runId: string) {
  return db.select().from(supplierPayments).where(eq(supplierPayments.runId, runId)).orderBy(asc(supplierPayments.createdAt));
}

const liveTotal = (payments: (typeof supplierPayments.$inferSelect)[], scale: number) =>
  sumDecimal(payments.filter(p => p.status !== 'CANCELLED' && p.status !== 'REVERSED').map(p => p.amount), scale);

export async function runDto(db: Database, r: Run, scale?: number) {
  const s = scale ?? (await baseCurrencyOf(db, r.companyId)).scale;
  const [account] = await db.select({ code: bankAccounts.code, name: bankAccounts.name }).from(bankAccounts).where(eq(bankAccounts.id, r.bankAccountId));
  const payments = (await listPayments(db, r.companyId, { runId: r.id })).sort((x, y) => x.supplierCode.localeCompare(y.supplierCode));
  const files = await db.select().from(paymentFiles).where(eq(paymentFiles.runId, r.id)).orderBy(asc(paymentFiles.sequence));
  const live = payments.filter(p => p.status !== 'CANCELLED' && p.status !== 'REVERSED');
  return {
    id: r.id,
    number: r.number,
    bankAccountId: r.bankAccountId,
    bankAccountCode: account?.code ?? '',
    bankAccountName: account?.name ?? '',
    paymentDate: r.paymentDate,
    payBy: r.payBy,
    // The database refuses CASH runs (payment_runs_method_ck).
    method: r.method as Exclude<PaymentMethod, 'CASH'>,
    currency: r.currency.trim(),
    status: r.status,
    total: sumDecimal(live.map(p => p.amount), s),
    paymentCount: live.length,
    createdBy: r.createdBy,
    createdByLabel: r.createdByLabel,
    approvedByLabel: r.approvedByLabel,
    approvedTotal: r.approvedTotal,
    releasedByLabel: r.releasedByLabel,
    releasedAt: r.releasedAt?.toISOString() ?? null,
    cancelReason: r.cancelReason,
    createdAt: r.createdAt.toISOString(),
    payments: payments.map(p => ({
      id: p.id,
      number: p.number,
      supplierId: p.supplierId,
      supplierName: p.supplierName,
      supplierCode: p.supplierCode,
      amount: p.amount,
      status: p.status,
      method: p.method as Exclude<PaymentMethod, 'CASH'>,
      supplierBankAccount: p.supplierBankAccount,
      chequeNumber: p.chequeNumber,
      lineCount: p.lines.length
    })),
    files: files.map(f => ({ sequence: f.sequence, format: f.format, fileHash: f.fileHash, paymentCount: f.paymentCount, total: f.total, isDuplicate: f.isDuplicate, reason: f.reason, generatedByLabel: f.generatedByLabel, createdAt: f.createdAt.toISOString() }))
  };
}

export async function listRuns(db: Database, companyId: string, filter: { status?: Run['status'] | undefined }) {
  const { scale } = await baseCurrencyOf(db, companyId);
  const rows = await db
    .select()
    .from(paymentRuns)
    .where(and(eq(paymentRuns.companyId, companyId), filter.status ? eq(paymentRuns.status, filter.status) : undefined))
    .orderBy(desc(paymentRuns.createdAt))
    .limit(100);
  return Promise.all(rows.map(r => runDto(db, r, scale)));
}

export const getRunDto = async (db: Database, companyId: string, id: string) => runDto(db, await getRun(db, companyId, id));

export interface RunInput {
  bankAccountId: string;
  paymentDate: string;
  payBy: string;
  /** Runs pay by transfer or cheque; cash payments are single payments from a cash account (T-19d, D-163). */
  method: Exclude<PaymentMethod, 'CASH'>;
  /** The suppliers to pay; omitted or empty, every supplier the proposal proposes. */
  supplierIds?: string[] | undefined;
  notes?: string | undefined;
}

/** What a run would pay and leave out, without creating anything (the same rules as `buildRun`). */
export async function previewRun(db: Database, companyId: string, input: Omit<RunInput, 'bankAccountId' | 'paymentDate' | 'notes'>) {
  const base = await baseCurrencyOf(db, companyId);
  const proposal = await payablesProposal(db, companyId, input.payBy);
  const supplierIds = proposal.groups.map(g => g.supplierId);
  const busy = supplierIds.length
    ? await db
        .select({ supplierId: supplierPayments.supplierId })
        .from(supplierPayments)
        .where(and(eq(supplierPayments.companyId, companyId), inArray(supplierPayments.supplierId, supplierIds), inArray(supplierPayments.status, [...OPEN_PAYMENT])))
    : [];
  const accounts = supplierIds.length
    ? await db
        .select()
        .from(supplierBankAccounts)
        .where(and(eq(supplierBankAccounts.companyId, companyId), inArray(supplierBankAccounts.supplierId, supplierIds), eq(supplierBankAccounts.isActive, true)))
    : [];
  const candidates: RunCandidate[] = proposal.groups.map(g => ({
    supplierId: g.supplierId,
    supplierName: g.supplierName,
    currency: g.currency,
    amount: g.amount,
    proposed: g.proposed,
    items: g.items.map(i => ({ id: i.id, amount: i.amount })),
    hasOpenPayment: busy.some(b => b.supplierId === g.supplierId),
    verifiedBankAccountIds: accounts.filter(a => a.supplierId === g.supplierId && a.verifiedAt !== null && a.currency.trim() === base.code).map(a => a.id)
  }));
  const plan = planPaymentRun(candidates, { baseCurrency: base.code, method: input.method, picked: input.supplierIds }, base.scale);
  return { currency: base.code, payBy: input.payBy, method: input.method, ...plan, held: proposal.held.map(h => ({ supplierName: h.supplierName, documentNumber: h.documentNumber, amount: h.amount })) };
}

/** Builds a draft run (D-148): one draft payment per supplier of the plan, all under the T-19a rules, in one transaction. */
export async function buildRun(db: Database, session: Session, companyId: string, input: RunInput) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const [account] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.companyId, companyId)));
    if (!account) throw notFound('Bank account');
    if (input.payBy < input.paymentDate) throw treasuryRefused(['The pay-by date is not before the payment date']);
    const plan = await previewRun(tx, companyId, input);
    if (!plan.included.length) throw treasuryRefused(['Nothing to pay: no supplier of the proposal can be paid by this run', ...plan.excluded.map(e => `${e.supplierName}: ${e.message}`)]);
    const number = await allocateNumber(tx, companyId, 'PRUN', yearOf(input.paymentDate));
    const [run] = await tx
      .insert(paymentRuns)
      .values({ tenantId: session.tenantId, companyId, number, bankAccountId: account.id, paymentDate: input.paymentDate, payBy: input.payBy, method: input.method, currency: base.code, createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    for (const entry of plan.included) {
      await createPayment(
        tx,
        session,
        companyId,
        { supplierId: entry.supplierId, bankAccountId: account.id, paymentDate: input.paymentDate, reference: number, notes: input.notes, method: input.method, supplierBankAccountId: entry.supplierBankAccountId ?? undefined, lines: entry.lines },
        run!.id
      );
    }
    await treasuryAudit(tx, session, companyId, 'payment_run', run!.id, 'CREATE', null, {
      number,
      bankAccount: account.code,
      paymentDate: input.paymentDate,
      payBy: input.payBy,
      method: input.method,
      total: plan.total,
      suppliers: plan.included.map(i => i.supplierName),
      excluded: plan.excluded.map(e => ({ supplier: e.supplierName, reason: e.reason }))
    });
    return { run: await runDto(tx, run!, base.scale), excluded: plan.excluded };
  });
}

/** The creator sends the run for approval: every draft payment in it is submitted. */
export async function submitRun(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const r = await getRun(tx, companyId, id, true);
    if (r.status !== 'DRAFT') throw treasuryRefused([`Run ${r.number} is ${r.status.toLowerCase()}; only a draft can be submitted`]);
    if (r.createdBy !== session.user.id) throw forbidden('not_creator', `Only ${r.createdByLabel}, who built this run, can submit it`);
    for (const p of await runPayments(tx, id)) if (p.status === 'DRAFT') await submitPayment(tx, session, companyId, p.id, true);
    const [after] = await tx.update(paymentRuns).set({ status: 'SUBMITTED' }).where(eq(paymentRuns.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'payment_run', id, 'SUBMIT', { status: r.status }, { status: 'SUBMITTED' });
    return runDto(tx, after!);
  });
}

/**
 * Approves or rejects the whole run (D-149). Approval: someone other than the creator, within their approval limit on the run's
 * total, then each submitted payment is approved under its own request (and its own limit check). Rejection returns the run and
 * its submitted payments to draft.
 */
export async function decideRun(db: Database, session: Session, companyId: string, id: string, approve: boolean, note: string | undefined) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const r = await getRun(tx, companyId, id, true);
    if (r.status !== 'SUBMITTED') throw treasuryRefused([`Run ${r.number} is ${r.status.toLowerCase()}; it is not waiting for approval`]);
    const payments = await runPayments(tx, id);
    const total = liveTotal(payments, base.scale);
    if (approve) {
      const decision = decideApproval(session.principal!, { id: r.id, companyId, type: PAYMENT_APPROVAL_TYPE, amount: total, createdBy: r.createdBy });
      if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), `${decision.message} (the run's total ${total}, default D-149)`);
    }
    for (const p of payments) if (p.status === 'SUBMITTED') await decidePayment(tx, session, companyId, p.id, approve, note, true);
    const [after] = await tx
      .update(paymentRuns)
      .set(approve ? { status: 'APPROVED', approvedBy: session.user.id, approvedByLabel: session.actorLabel, approvedTotal: total } : { status: 'DRAFT' })
      .where(eq(paymentRuns.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'payment_run', id, approve ? 'APPROVE' : 'REJECT', { status: r.status }, { status: after!.status, total, note: note ?? null });
    return runDto(tx, after!, base.scale);
  });
}

/** The creator takes a submitted run back to draft before anyone decides it: its pending requests are cancelled. */
export async function withdrawRun(db: Database, session: Session, companyId: string, id: string) {
  return db.transaction(async tx => {
    const r = await getRun(tx, companyId, id, true);
    if (r.status !== 'SUBMITTED') throw treasuryRefused([`Run ${r.number} is ${r.status.toLowerCase()}; only a submitted run can be withdrawn`]);
    if (r.createdBy !== session.user.id) throw forbidden('not_creator', `Only ${r.createdByLabel}, who built this run, can withdraw it`);
    const payments = await runPayments(tx, id);
    if (payments.some(p => p.status === 'APPROVED')) throw treasuryRefused(['Some payments of the run are already approved; take them out or cancel the run']);
    for (const p of payments) if (p.status === 'SUBMITTED') await decidePaymentBack(tx, session, companyId, p);
    const [after] = await tx.update(paymentRuns).set({ status: 'DRAFT' }).where(eq(paymentRuns.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'payment_run', id, 'WITHDRAW', { status: r.status }, { status: 'DRAFT' });
    return runDto(tx, after!);
  });
}

/** A withdrawn payment goes back to draft with its request cancelled (not rejected: nobody decided it). */
async function decidePaymentBack(tx: Database, session: Session, companyId: string, p: typeof supplierPayments.$inferSelect) {
  if (p.approvalRequestId) {
    await tx.update(approvalRequests).set({ status: 'CANCELLED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: 'Run withdrawn by its creator' }).where(and(eq(approvalRequests.id, p.approvalRequestId), eq(approvalRequests.status, 'PENDING')));
  }
  await tx.update(supplierPayments).set({ status: 'DRAFT', approvalRequestId: null }).where(eq(supplierPayments.id, p.id));
  await treasuryAudit(tx, session, companyId, 'supplier_payment', p.id, 'WITHDRAW', { status: 'SUBMITTED' }, { status: 'DRAFT' });
}

/**
 * Releases the approved run (D-149): by an active signatory of the account who neither built nor approved it, within their
 * signing limit on the run's total; then every payment is released (posted once with its PAY number, a cheque issued for a cheque
 * run). One refusal stops everything.
 */
export async function releaseRun(db: Database, session: Session, companyId: string, id: string) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const r = await getRun(tx, companyId, id, true);
    if (r.status !== 'APPROVED') throw treasuryRefused([`Run ${r.number} is ${r.status.toLowerCase()}; only an approved run can be released`]);
    if (r.createdBy === session.user.id) throw sodRefused('You built this run; a signatory who neither built nor approved it must release it (default D-149)');
    if (r.approvedBy === session.user.id) throw sodRefused('You approved this run; a signatory who neither built nor approved it must release it (default D-149)');
    const payments = await runPayments(tx, id);
    const total = liveTotal(payments, base.scale);
    if (compareDecimal(total, r.approvedTotal ?? '0', base.scale) !== 0) throw treasuryRefused([`The run's total ${total} is not the approved ${r.approvedTotal}; it needs approval again`]);
    const signatories = await tx.select().from(bankAccountSignatories).where(eq(bankAccountSignatories.bankAccountId, r.bankAccountId));
    const signErrors = signatoryErrors(signatories.map(x => ({ userId: x.userId, isActive: x.isActive, validFrom: x.validFrom, validTo: x.validTo, limit: x.signingLimit })), session.user.id, total, r.paymentDate, base.scale);
    if (signErrors.length) throw forbidden('not_signatory', `${signErrors.join('; ')} (the run's total ${total}, default D-149)`);
    for (const p of payments) if (p.status === 'APPROVED') await postPayment(tx, session, companyId, p.id, true);
    const [after] = await tx
      .update(paymentRuns)
      .set({ status: 'RELEASED', releasedBy: session.user.id, releasedByLabel: session.actorLabel, releasedAt: new Date() })
      .where(eq(paymentRuns.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'payment_run', id, 'RELEASE', { status: r.status }, { status: 'RELEASED', total });
    return runDto(tx, after!, base.scale);
  });
}

/** Takes one payment out of a run before release (D-150): it is cancelled; an approved run then needs approval again. */
export async function removeRunPayment(db: Database, session: Session, companyId: string, id: string, paymentId: string, reason: string, mayCancelOthers: boolean) {
  return db.transaction(async tx => {
    const r = await getRun(tx, companyId, id, true);
    if (!['DRAFT', 'SUBMITTED', 'APPROVED'].includes(r.status)) throw treasuryRefused([`Run ${r.number} is ${r.status.toLowerCase()}; reverse a released payment instead`]);
    if (r.createdBy !== session.user.id && !mayCancelOthers) throw forbidden('not_creator', `Only ${r.createdByLabel}, who built this run, or a payment approver can take a payment out`);
    const payments = await runPayments(tx, id);
    const p = payments.find(x => x.id === paymentId);
    if (!p) throw notFound('Payment of this run');
    if (payments.filter(x => x.status !== 'CANCELLED').length <= 1) throw treasuryRefused(['This is the last payment of the run; cancel the run instead']);
    await cancelPayment(tx, session, companyId, paymentId, reason, true, true);
    const reopen = r.status === 'APPROVED';
    const [after] = await tx
      .update(paymentRuns)
      .set(reopen ? { status: 'SUBMITTED', approvedBy: null, approvedByLabel: null, approvedTotal: null } : {})
      .where(eq(paymentRuns.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'payment_run', id, 'REMOVE_PAYMENT', { status: r.status }, { status: after!.status, payment: paymentId, reason, needsApprovalAgain: reopen });
    return runDto(tx, after!);
  });
}

/** Cancels a run not yet released, with every payment still open in it. */
export async function cancelRun(db: Database, session: Session, companyId: string, id: string, reason: string, mayCancelOthers: boolean) {
  return db.transaction(async tx => {
    const r = await getRun(tx, companyId, id, true);
    if (!['DRAFT', 'SUBMITTED', 'APPROVED'].includes(r.status)) throw treasuryRefused([`Run ${r.number} is ${r.status.toLowerCase()}; only a run not yet released can be cancelled`]);
    if (r.createdBy !== session.user.id && !mayCancelOthers) throw forbidden('not_creator', `Only ${r.createdByLabel}, who built this run, or a payment approver can cancel it`);
    for (const p of await runPayments(tx, id)) if (p.status !== 'CANCELLED') await cancelPayment(tx, session, companyId, p.id, reason, true, true);
    const [after] = await tx.update(paymentRuns).set({ status: 'CANCELLED', cancelReason: reason, approvedBy: null, approvedByLabel: null, approvedTotal: null }).where(eq(paymentRuns.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'payment_run', id, 'CANCEL', { status: r.status }, { status: 'CANCELLED', reason });
    return runDto(tx, after!);
  });
}

/**
 * The payment file of a released transfer run (D-154), built on the server for download only. The file holds full account numbers,
 * so it is not stored: its hash, format and who made it are. A second download needs a reason and is recorded as a duplicate.
 */
export async function paymentFile(db: Database, session: Session, companyId: string, id: string, format: PaymentFileFormat, reason: string | undefined) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const r = await getRun(tx, companyId, id, true);
    if (r.status !== 'RELEASED') throw treasuryRefused([`Run ${r.number} is ${r.status.toLowerCase()}; a payment file is made only for a released run`]);
    if (r.method !== 'TRANSFER') throw treasuryRefused(['A cheque run has no payment file; its cheques are in the register']);
    const previous = await tx.select({ sequence: paymentFiles.sequence }).from(paymentFiles).where(eq(paymentFiles.runId, id));
    const duplicate = previous.length > 0;
    if (duplicate && !reason?.trim()) throw treasuryRefused([`The file of run ${r.number} was already downloaded ${previous.length} time(s); give a reason to download it again (default D-154)`]);
    const [company] = await tx.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId));
    const [account] = await tx.select({ a: bankAccounts, swift: banks.swiftCode }).from(bankAccounts).innerJoin(banks, eq(banks.id, bankAccounts.bankId)).where(eq(bankAccounts.id, r.bankAccountId));
    const rows = await tx
      .select({ p: supplierPayments, sba: supplierBankAccounts })
      .from(supplierPayments)
      .innerJoin(supplierBankAccounts, eq(supplierBankAccounts.id, supplierPayments.supplierBankAccountId))
      .where(and(eq(supplierPayments.runId, id), eq(supplierPayments.status, 'POSTED')))
      .orderBy(asc(supplierPayments.number));
    const sequence = previous.length + 1;
    const input = {
      runNumber: r.number,
      sequence,
      createdAt: new Date().toISOString().slice(0, 19),
      executionDate: r.paymentDate,
      debtor: { companyName: company?.name ?? '', accountNumber: account!.a.accountNumber, iban: account!.a.iban, bankSwift: account!.swift ?? '', currency: r.currency.trim() },
      lines: rows.map(x => ({ number: x.p.number!, amount: x.p.amount, currency: x.p.currency.trim(), beneficiaryName: x.sba.beneficiaryName, accountNumber: x.sba.accountNumber, iban: x.sba.iban, swiftCode: x.sba.swiftCode, reference: x.p.number! })),
      scale: base.scale
    };
    const errors = paymentFileErrors(input);
    if (errors.length) throw treasuryRefused(errors);
    const file = buildPaymentFile(format, input);
    const fileHash = createHash('sha256').update(file.content).digest('hex');
    const total = sumDecimal(rows.map(x => x.p.amount), base.scale);
    await tx.insert(paymentFiles).values({
      tenantId: session.tenantId,
      companyId,
      runId: id,
      sequence,
      format,
      fileHash,
      paymentCount: rows.length,
      total,
      isDuplicate: duplicate,
      reason: duplicate ? reason!.trim() : null,
      generatedBy: session.user.id,
      generatedByLabel: session.actorLabel
    });
    await treasuryAudit(tx, session, companyId, 'payment_run', id, duplicate ? 'FILE_DUPLICATE' : 'FILE', null, { format, sequence, fileHash, paymentCount: rows.length, total, reason: duplicate ? reason!.trim() : null });
    return { fileName: `${r.number}-${sequence}.${file.extension}`, mediaType: file.mediaType, content: file.content, fileHash, duplicate };
  });
}
