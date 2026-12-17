import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  PAYMENT_APPROVAL_TYPE,
  SUPPLIER_PAYMENT_RULE,
  carryingForLines,
  compareDecimal,
  convertToBase,
  decideApproval,
  foreignPaymentPostingLines,
  FX_SETTLEMENT_RULE,
  totalCarrying,
  normalizeDecimal,
  payInFull,
  paymentAllocationErrors,
  settle,
  signatoryErrors,
  subtractDecimal,
  sumDecimal,
  supplierPaymentPostingLines,
  formatChequeNumber,
  maskAccountNumber,
  postDatedIssueErrors,
  type PaymentItem,
  type PaymentMethod
} from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { apOpenItems, approvalRequests, bankAccountSignatories, bankAccounts, financeSettings, glAccounts, issuedCheques, journalEntries, paymentAllocations, pettyCashFunds, supplierBankAccounts, supplierCreditNotes, supplierInvoices, supplierPayments, suppliers } from '../db/schema.ts';
import { AppError, conflict, forbidden, notFound } from '../errors.ts';
import { getJournal, postReversal, postSystemJournal } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { issueCheque, issuePostDatedLeaf, postDatedLeafOf, voidChequeOfPayment, voidPostDatedLeaf } from './cheques.ts';
import { apAccountFor, currencyScaleOf, rateInForce } from '../p2p/common.ts';
import { baseCurrencyOf, findPostingEvent, openPeriodFor, recordPostingEvent, reversalPeriod, settingsOf, sodRefused, today, treasuryAudit, treasuryRefused, yearOf } from './common.ts';

// Supplier payments (plan T-19a, defaults D-132 to D-135). A payment pays one supplier from one bank account; its lines name the AP
// open items it settles (credit and debit notes are netted as negative lines). It is entered by one person, approved by a second
// within their limit and released by a third who signs on the bank account; release posts it once (rule TR-PAY-1: Dr AP control,
// Cr bank) with its PAY number and settles the items. Reversal posts the opposite journal and reopens the items.

type Payment = typeof supplierPayments.$inferSelect;
type OpenItem = typeof apOpenItems.$inferSelect;

export const PAYMENT_SOURCE = 'supplier_payment';
const OPEN_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED'] as const;

export interface PaymentInput {
  supplierId: string;
  bankAccountId: string;
  paymentDate: string;
  reference?: string | undefined;
  notes?: string | undefined;
  /** The items to settle and by how much; omitted, every open item of the supplier that may be paid is paid in full. */
  lines?: { openItemId: string; amount: string }[] | undefined;
  /** T-19c (D-151): TRANSFER (default) or CHEQUE. */
  method?: PaymentMethod | undefined;
  /** T-19c (D-153): the verified supplier bank account of a transfer; omitted, the supplier's only verified one. */
  supplierBankAccountId?: string | undefined;
  /** T-19c (D-155): needed when a released payment to the supplier has the same amount and date. */
  duplicateReason?: string | undefined;
}

export async function getPayment(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(supplierPayments).where(and(eq(supplierPayments.id, id), eq(supplierPayments.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Supplier payment');
  return row;
}

async function journalNumber(db: Database, id: string | null) {
  if (!id) return null;
  const [row] = await db.select({ number: journalEntries.number }).from(journalEntries).where(eq(journalEntries.id, id));
  return row?.number ?? null;
}

export async function paymentDto(db: Database, p: Payment) {
  const [supplier] = await db.select({ name: suppliers.name, code: suppliers.code }).from(suppliers).where(eq(suppliers.id, p.supplierId));
  const [bank] = await db.select({ code: bankAccounts.code, name: bankAccounts.name, glAccountId: bankAccounts.glAccountId }).from(bankAccounts).where(eq(bankAccounts.id, p.bankAccountId));
  const [gl] = bank ? await db.select({ code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.id, bank.glAccountId)) : [];
  const [sba] = p.supplierBankAccountId ? await db.select().from(supplierBankAccounts).where(eq(supplierBankAccounts.id, p.supplierBankAccountId)) : [];
  // T-19f (D-185): a voided post-dated leaf may sit beside the leaf that replaced it; the live (or latest) one is shown.
  const leaves = await db.select().from(issuedCheques).where(eq(issuedCheques.paymentId, p.id)).orderBy(desc(issuedCheques.chequeNumber));
  const cheque = leaves.find(c => c.status !== 'VOID') ?? leaves[0];
  const lines = await db
    .select({ a: paymentAllocations, item: apOpenItems, invoiceNumber: supplierInvoices.number, supplierInvoiceNo: supplierInvoices.supplierInvoiceNo, noteNumber: supplierCreditNotes.number })
    .from(paymentAllocations)
    .innerJoin(apOpenItems, eq(apOpenItems.id, paymentAllocations.openItemId))
    .leftJoin(supplierCreditNotes, eq(supplierCreditNotes.id, apOpenItems.creditNoteId))
    .innerJoin(supplierInvoices, eq(supplierInvoices.id, sql`coalesce(${apOpenItems.invoiceId}, ${supplierCreditNotes.invoiceId})`))
    .where(eq(paymentAllocations.paymentId, p.id))
    .orderBy(asc(apOpenItems.dueDate), asc(paymentAllocations.createdAt));
  return {
    id: p.id,
    number: p.number,
    supplierId: p.supplierId,
    supplierName: supplier?.name ?? '',
    supplierCode: supplier?.code ?? '',
    bankAccountId: p.bankAccountId,
    bankAccountCode: bank?.code ?? '',
    bankAccountName: bank?.name ?? '',
    bankGlAccountCode: gl?.code ?? '',
    paymentDate: p.paymentDate,
    currency: p.currency.trim(),
    amount: p.amount,
    /** T-19i (D-208): for a supplier kept in a foreign currency, the currency, face amount and rate; `amount` stays the bank leg in base currency. */
    foreignCurrency: p.foreignCurrency?.trim() ?? null,
    foreignAmount: p.foreignAmount,
    exchangeRate: p.exchangeRate,
    reference: p.reference,
    notes: p.notes,
    status: p.status,
    approvalRequestId: p.approvalRequestId,
    journalId: p.journalId,
    journalNumber: await journalNumber(db, p.journalId),
    reversalJournalId: p.reversalJournalId,
    reversalJournalNumber: await journalNumber(db, p.reversalJournalId),
    reversalReason: p.reversalReason,
    runId: p.runId,
    method: p.method,
    supplierBankAccountId: p.supplierBankAccountId,
    supplierBankAccount: sba ? { bankName: sba.bankName, beneficiaryName: sba.beneficiaryName, accountMasked: maskAccountNumber(sba.iban || sba.accountNumber), verified: sba.verifiedAt !== null } : null,
    chequeNumber: cheque ? formatChequeNumber(cheque.chequeNumber) : null,
    chequeStatus: cheque?.status ?? null,
    createdBy: p.createdBy,
    createdByLabel: p.createdByLabel,
    approvedByLabel: p.approvedByLabel,
    postedByLabel: p.postedByLabel,
    postedAt: p.postedAt?.toISOString() ?? null,
    lines: lines.map(l => ({
      id: l.a.id,
      openItemId: l.a.openItemId,
      documentType: (l.item.creditNoteId ? 'CREDIT_NOTE' : 'INVOICE') as 'INVOICE' | 'CREDIT_NOTE',
      documentNumber: l.noteNumber ?? l.invoiceNumber ?? '',
      supplierInvoiceNo: l.supplierInvoiceNo,
      dueDate: l.item.dueDate,
      itemAmount: l.item.amount,
      amount: l.a.amount,
      baseAmount: l.a.baseAmount ?? (p.foreignCurrency ? null : l.a.amount),
      releasedAt: l.a.releasedAt?.toISOString() ?? null
    }))
  };
}

/** The supplier's open items in the base currency, as payment checks see them (D-133, D-134); locked when asked. */
async function payableItems(db: Database, companyId: string, supplierId: string, excludePaymentId: string | null, lock: boolean) {
  const query = db
    .select({ item: apOpenItems, onHold: supplierInvoices.onHold, invoiceStatus: supplierInvoices.status })
    .from(apOpenItems)
    .leftJoin(supplierCreditNotes, eq(supplierCreditNotes.id, apOpenItems.creditNoteId))
    .innerJoin(supplierInvoices, eq(supplierInvoices.id, sql`coalesce(${apOpenItems.invoiceId}, ${supplierCreditNotes.invoiceId})`))
    .where(and(eq(apOpenItems.companyId, companyId), eq(apOpenItems.supplierId, supplierId), eq(apOpenItems.status, 'OPEN')))
    .orderBy(asc(apOpenItems.dueDate), asc(apOpenItems.createdAt));
  const rows = lock ? await query.for('update', { of: apOpenItems }) : await query;
  const ids = rows.map(r => r.item.id);
  const busy = ids.length
    ? await db
        .select({ openItemId: paymentAllocations.openItemId })
        .from(paymentAllocations)
        .innerJoin(supplierPayments, eq(supplierPayments.id, paymentAllocations.paymentId))
        .where(and(inArray(paymentAllocations.openItemId, ids), isNull(paymentAllocations.releasedAt), inArray(supplierPayments.status, [...OPEN_STATUSES]), excludePaymentId ? ne(supplierPayments.id, excludePaymentId) : undefined))
    : [];
  const items: PaymentItem[] = rows.map(r => ({
    id: r.item.id,
    supplierId: r.item.supplierId,
    currency: r.item.currency,
    amount: r.item.amount,
    settled: r.item.settledAmount,
    onHold: r.onHold || r.invoiceStatus !== 'POSTED',
    inOtherPayment: busy.some(b => b.openItemId === r.item.id)
  }));
  return { items, rows: rows.map(r => r.item) };
}

/**
 * The bank account a payment leaves from: active, of the company, in the base currency (D-138). A CASH account pays only by method
 * CASH, and method CASH is paid only from a CASH account (T-19d, D-163).
 */
async function payingAccount(db: Database, companyId: string, id: string, baseCode: string, method: PaymentMethod) {
  const [account] = await db.select().from(bankAccounts).where(and(eq(bankAccounts.id, id), eq(bankAccounts.companyId, companyId)));
  if (!account) throw notFound('Bank account');
  const errors: string[] = [];
  if (account.status !== 'ACTIVE') errors.push(`Bank account ${account.code} is closed`);
  if (account.currency.trim() !== baseCode) errors.push(`Payments are made in ${baseCode} only for now (default D-138)`);
  if (account.kind === 'CASH' && method !== 'CASH') errors.push(`${account.code} is a cash account; it pays only in cash (default D-163)`);
  if (account.kind !== 'CASH' && method === 'CASH') errors.push(`A cash payment is made from a cash account, not from bank account ${account.code} (default D-163)`);
  const [fund] = await db.select({ code: pettyCashFunds.code }).from(pettyCashFunds).where(and(eq(pettyCashFunds.bankAccountId, account.id), eq(pettyCashFunds.status, 'ACTIVE')));
  if (fund) errors.push(`${account.code} carries petty cash fund ${fund.code} and is used only for petty cash (default D-175)`);
  if (errors.length) throw treasuryRefused(errors);
  const [gl] = await db.select().from(glAccounts).where(eq(glAccounts.id, account.glAccountId));
  return { account, gl: gl! };
}

/**
 * The supplier bank account a transfer pays to (D-153): the one named, or the supplier's only active verified account in the
 * currency; it must be active, verified by a second person and of this supplier.
 */
export async function transferAccountOf(db: Database, companyId: string, supplierId: string, currency: string, named: string | undefined) {
  const rows = await db
    .select()
    .from(supplierBankAccounts)
    .where(and(eq(supplierBankAccounts.companyId, companyId), eq(supplierBankAccounts.supplierId, supplierId), eq(supplierBankAccounts.isActive, true)));
  const usable = rows.filter(r => r.verifiedAt !== null && r.currency.trim() === currency);
  if (named) {
    const row = rows.find(r => r.id === named);
    if (!row) throw treasuryRefused(['The supplier bank account is not an active account of this supplier']);
    if (!usable.includes(row)) throw treasuryRefused([`The supplier bank account must be verified by a second person and in ${currency} before a transfer names it (default D-153)`]);
    return row.id;
  }
  if (usable.length !== 1) {
    throw treasuryRefused([usable.length ? 'The supplier has more than one verified bank account; choose the one to pay' : `The supplier has no bank account in ${currency} verified by a second person; a transfer cannot be made (default D-153)`]);
  }
  return usable[0]!.id;
}

/** The number of a released payment to the supplier with the same amount and date, if any (D-155). */
async function sameReleasedPayment(db: Database, companyId: string, supplierId: string, amount: string, date: string) {
  const [row] = await db
    .select({ number: supplierPayments.number })
    .from(supplierPayments)
    .where(and(eq(supplierPayments.companyId, companyId), eq(supplierPayments.supplierId, supplierId), eq(supplierPayments.status, 'POSTED'), eq(supplierPayments.amount, amount), eq(supplierPayments.paymentDate, date)));
  return row?.number ?? null;
}

/** The verified bank details of an approved or released transfer must still be those verified at approval (D-153). */
async function verifiedAtOf(db: Database, p: Payment) {
  if (p.method !== 'TRANSFER') return null;
  const [sba] = p.supplierBankAccountId ? await db.select().from(supplierBankAccounts).where(eq(supplierBankAccounts.id, p.supplierBankAccountId)) : [];
  if (!sba || !sba.isActive || !sba.verifiedAt) throw treasuryRefused(['The supplier bank details are no longer active and verified; they must be verified by a second person again (default D-153)']);
  return sba.verifiedAt;
}

/** A payment built by a run is submitted, approved, released and cancelled through its run (D-149, D-150); it is reversed alone. */
const inRun = (p: Payment) => treasuryRefused(['This payment belongs to a payment run; act on the run (default D-149)']);

/** An amount at the decimals of its currency; refused, not a server error, when it has more (D-209). */
const amountAt = (value: string, scale: number, currency: string) => {
  try {
    return normalizeDecimal(value, scale);
  } catch {
    throw treasuryRefused([`${currency} amounts have at most ${scale} decimal places`]);
  }
};

/** Enters a draft payment (D-132): the supplier, the paying bank account and the items it settles. Nothing is posted yet. */
export async function createPayment(db: Database, session: Session, companyId: string, input: PaymentInput, runId: string | null = null) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const [supplier] = await tx.select().from(suppliers).where(and(eq(suppliers.id, input.supplierId), eq(suppliers.companyId, companyId)));
    if (!supplier) throw notFound('Supplier');
    const currency = supplier.currency.trim();
    const foreign = currency !== base.code;
    const method = input.method ?? 'TRANSFER';
    if (foreign) {
      // T-19i (D-208, D-209): a foreign supplier is paid one payment at a time, from a base-currency account, by transfer or cheque dated today or before.
      const refusals: string[] = [];
      if (runId) refusals.push(`${supplier.code} is kept in ${currency}; payment runs pay base-currency suppliers only (default D-208)`);
      if (method === 'CASH') refusals.push(`${supplier.code} is kept in ${currency}; a foreign-currency supplier is not paid in cash (default D-208)`);
      if (input.paymentDate > today()) refusals.push(`A payment in ${currency} cannot be dated after today; its exchange rate is that of the payment date (default D-209)`);
      if (refusals.length) throw treasuryRefused(refusals);
    }
    await payingAccount(tx, companyId, input.bankAccountId, base.code, method);
    const fs = foreign ? await currencyScaleOf(tx, currency) : s;
    const rate = foreign ? await rateInForce(tx, companyId, currency, input.paymentDate, `paying ${supplier.code}`) : '1';
    const { items } = await payableItems(tx, companyId, supplier.id, null, true);
    const plan = input.lines?.length ? input.lines.map(l => ({ itemId: l.openItemId, amount: amountAt(l.amount, fs, currency) })) : payInFull(items.filter(i => !i.onHold && !i.inOtherPayment), fs);
    const errors = paymentAllocationErrors(plan, items, { supplierId: supplier.id, currency }, fs);
    if (errors.length) throw treasuryRefused(errors);
    const faceAmount = sumDecimal(plan.map(p => p.amount), fs);
    const amount = foreign ? convertToBase(faceAmount, rate, s) : faceAmount;
    if (foreign && compareDecimal(amount, '0', s) <= 0) throw treasuryRefused([`${currency} ${faceAmount} at ${rate} is less than the smallest ${base.code} unit; nothing would leave the bank`]);
    const supplierBankAccountId = method === 'TRANSFER' ? await transferAccountOf(tx, companyId, supplier.id, currency, input.supplierBankAccountId) : null;
    const duplicate = await sameReleasedPayment(tx, companyId, supplier.id, amount, input.paymentDate);
    if (duplicate && !input.duplicateReason?.trim()) throw treasuryRefused([`Payment ${duplicate} to ${supplier.code} for ${amount} on ${input.paymentDate} is already released; give a reason to pay the same again (default D-155)`]);
    const [p] = await tx
      .insert(supplierPayments)
      .values({
        tenantId: session.tenantId,
        companyId,
        supplierId: supplier.id,
        bankAccountId: input.bankAccountId,
        paymentDate: input.paymentDate,
        currency: base.code,
        amount,
        ...(foreign ? { foreignCurrency: currency, foreignAmount: faceAmount, exchangeRate: rate } : {}),
        reference: input.reference ?? '',
        notes: input.notes ?? '',
        runId,
        method,
        supplierBankAccountId,
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    await tx.insert(paymentAllocations).values(plan.map(l => ({ tenantId: session.tenantId, companyId, paymentId: p!.id, openItemId: l.itemId, amount: l.amount })));
    const dto = await paymentDto(tx, p!);
    await treasuryAudit(tx, session, companyId, 'supplier_payment', p!.id, 'CREATE', null, { ...dto, lines: plan, ...(duplicate ? { duplicateOf: duplicate, duplicateReason: input.duplicateReason!.trim() } : {}) });
    return dto;
  });
}

/** Changes the date, reference or notes of a draft (the lines are fixed: cancel and enter again to change them). */
export async function updatePayment(db: Database, session: Session, companyId: string, id: string, input: { paymentDate?: string | undefined; reference?: string | undefined; notes?: string | undefined }) {
  return db.transaction(async tx => {
    const p = await getPayment(tx, companyId, id, true);
    if (p.status !== 'DRAFT') throw treasuryRefused([`The payment is ${p.status.toLowerCase()}; only a draft can be changed`]);
    if (p.createdBy !== session.user.id) throw forbidden('not_creator', `Only ${p.createdByLabel}, who entered this payment, can change it`);
    if (p.foreignCurrency && input.paymentDate && input.paymentDate !== p.paymentDate) throw treasuryRefused(['The date of a payment in a foreign currency fixes its exchange rate; cancel it and enter it again to change the date (default D-209)']);
    const [after] = await tx
      .update(supplierPayments)
      .set({ paymentDate: input.paymentDate ?? p.paymentDate, reference: input.reference ?? p.reference, notes: input.notes ?? p.notes })
      .where(eq(supplierPayments.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'supplier_payment', id, 'UPDATE', { paymentDate: p.paymentDate, reference: p.reference, notes: p.notes }, input);
    return paymentDto(tx, after!);
  });
}

/** Sends a draft for approval (D-132): one request on its amount in the base currency. */
export async function submitPayment(db: Database, session: Session, companyId: string, id: string, viaRun = false) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const p = await getPayment(tx, companyId, id, true);
    if (p.runId && !viaRun) throw inRun(p);
    if (p.status !== 'DRAFT') throw treasuryRefused([`The payment is ${p.status.toLowerCase()}; only a draft can be submitted`]);
    if (p.createdBy !== session.user.id) throw forbidden('not_creator', `Only ${p.createdByLabel}, who entered this payment, can submit it`);
    const [supplier] = await tx.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, p.supplierId));
    const [request] = await tx
      .insert(approvalRequests)
      .values({ tenantId: session.tenantId, companyId, documentType: PAYMENT_APPROVAL_TYPE, documentId: p.id, description: `Supplier payment to ${supplier?.name ?? ''}`, amount: p.amount, currency: base.code, requestedBy: session.user.id })
      .returning();
    const [after] = await tx.update(supplierPayments).set({ status: 'SUBMITTED', approvalRequestId: request!.id }).where(eq(supplierPayments.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'supplier_payment', id, 'SUBMIT', { status: p.status }, { status: 'SUBMITTED', approvalRequestId: request!.id, amount: p.amount });
    return paymentDto(tx, after!);
  });
}

/** One approval by a payment.approve holder other than the creator, with APPROVE and within their limit (D-132). Rejection returns it to draft. */
export async function decidePayment(db: Database, session: Session, companyId: string, id: string, approve: boolean, note: string | undefined, viaRun = false) {
  return db.transaction(async tx => {
    const p = await getPayment(tx, companyId, id, true);
    if (p.runId && !viaRun) throw inRun(p);
    if (p.status !== 'SUBMITTED' || !p.approvalRequestId) throw treasuryRefused([`The payment is ${p.status.toLowerCase()}; it is not waiting for approval`]);
    const [request] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, p.approvalRequestId)).for('update');
    if (!request || request.status !== 'PENDING') throw conflict('approval_not_pending', 'This request has already been decided or cancelled');
    const base = await baseCurrencyOf(tx, companyId);
    if (request.currency.trim() !== base.code) throw new AppError(422, 'approval_currency_unsupported', `Approval limits are in ${base.code}; this payment is in ${request.currency}`);
    if (compareDecimal(request.amount, p.amount) !== 0) throw treasuryRefused([`The approval request is for ${request.amount}, but the payment is for ${p.amount}`]);
    const decision = decideApproval(session.principal!, { id: request.id, companyId, type: PAYMENT_APPROVAL_TYPE, amount: p.amount, createdBy: p.createdBy });
    if (decision.allowed === false) throw forbidden(decision.code.toLowerCase(), decision.message);
    const verifiedAt = approve ? await verifiedAtOf(tx, p) : null;
    await tx.update(approvalRequests).set({ status: approve ? 'APPROVED' : 'REJECTED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: note ?? null }).where(eq(approvalRequests.id, request.id));
    const [after] = await tx
      .update(supplierPayments)
      .set(approve ? { status: 'APPROVED', approvedBy: session.user.id, approvedByLabel: session.actorLabel, bankDetailsVerifiedAt: verifiedAt } : { status: 'DRAFT', approvalRequestId: null })
      .where(eq(supplierPayments.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'approval_request', request.id, approve ? 'APPROVE' : 'REJECT', { status: 'PENDING' }, { status: approve ? 'APPROVED' : 'REJECTED', decisionNote: note ?? null });
    await treasuryAudit(tx, session, companyId, 'supplier_payment', id, approve ? 'APPROVE' : 'REJECT', { status: p.status }, { status: after!.status, note: note ?? null });
    return paymentDto(tx, after!);
  });
}

/**
 * Releases an approved payment (D-132, D-135): by someone who neither entered nor approved it and is an active signatory of the
 * bank account on the payment date within their signing limit. The items are checked again (still open, not on hold, not
 * overpaid); the PAY number is allocated and the journal posted (Dr AP control, Cr bank) once, in the open period of the payment
 * date, and each item's settled amount rises by its line, closing it when fully paid.
 */
export async function postPayment(db: Database, session: Session, companyId: string, id: string, viaRun = false) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  const settings = await settingsOf(db, companyId);
  return db.transaction(async tx => {
    const p = await getPayment(tx, companyId, id, true);
    if (p.runId && !viaRun) throw inRun(p);
    if (await findPostingEvent(tx, companyId, PAYMENT_SOURCE, id, 'SUPPLIER_PAYMENT_POSTED')) return paymentDto(tx, p);
    if (p.status !== 'APPROVED') throw treasuryRefused([`The payment is ${p.status.toLowerCase()}; only an approved payment can be released`]);
    if (p.createdBy === session.user.id) throw sodRefused('You entered this payment; a signatory who neither entered nor approved it must release it (default D-132)');
    if (p.approvedBy === session.user.id) throw sodRefused('You approved this payment; a signatory who neither entered nor approved it must release it (default D-132)');
    // T-19f (D-184): a cheque dated after today is handed over as a post-dated cheque and released on or after its date.
    if (p.method === 'CHEQUE' && p.paymentDate > today()) {
      const pdc = await postDatedLeafOf(tx, id);
      throw treasuryRefused([pdc ? `Post-dated cheque ${formatChequeNumber(pdc.chequeNumber)} is dated ${p.paymentDate}; release the payment on or after that date (default D-184)` : `The cheque is dated ${p.paymentDate}, after today; issue it as a post-dated cheque and release it on or after that date (default D-184)`]);
    }
    const { account, gl } = await requireSignatory(tx, session, companyId, p, base.code, s);
    if (p.method === 'TRANSFER') {
      const verifiedAt = await verifiedAtOf(tx, p);
      if (verifiedAt?.getTime() !== p.bankDetailsVerifiedAt?.getTime()) throw treasuryRefused(['The supplier bank details changed after approval; cancel the payment and enter it again (default D-153)']);
    }
    const period = await openPeriodFor(tx, companyId, p.paymentDate);
    const lines = await tx.select().from(paymentAllocations).where(and(eq(paymentAllocations.paymentId, id), isNull(paymentAllocations.releasedAt)));
    const foreignCode = p.foreignCurrency?.trim() ?? null;
    const fs = foreignCode ? await currencyScaleOf(tx, foreignCode) : s;
    const { items, rows } = await payableItems(tx, companyId, p.supplierId, id, true);
    const errors = paymentAllocationErrors(lines.map(l => ({ itemId: l.openItemId, amount: l.amount })), items, { supplierId: p.supplierId, currency: foreignCode ?? p.currency }, fs);
    if (errors.length) throw treasuryRefused(errors);
    const [supplier] = await tx.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, p.supplierId));
    // T-19i (D-211): the carrying amount each line releases; a base payment carries its own amount.
    const carrying = foreignCode ? await carryingOf(tx, lines, rows, fs, s) : lines.map(l => ({ itemId: l.openItemId, carrying: l.amount }));
    for (const l of lines) await tx.update(paymentAllocations).set({ baseAmount: carrying.find(c => c.itemId === l.openItemId)!.carrying }).where(eq(paymentAllocations.id, l.id));
    const number = await allocateNumber(tx, companyId, 'PAY', yearOf(p.paymentDate));
    let postingLines;
    if (foreignCode) {
      const control = await apAccountFor(tx, companyId, foreignCode, base.code, settings);
      const [fin] = await tx.select({ fx: financeSettings.fxGainLossAccountId }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
      if (!fin) throw treasuryRefused(['Set the FX gain or loss account in the finance settings before paying in a foreign currency (default D-210)']);
      const [fxAccount] = await tx.select({ code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.id, fin.fx));
      postingLines = foreignPaymentPostingLines(
        { bankAccountCode: gl.code, controlAccountCode: control.code, fxAccountCode: fxAccount!.code, currency: foreignCode, foreignAmount: p.foreignAmount!, carrying: totalCarrying(carrying, s), bankBase: p.amount, reference: number, party: supplier!.name },
        fs,
        s
      );
    } else postingLines = supplierPaymentPostingLines({ bankAccountCode: gl.code, apAccountCode: settings.apAccountCode, amount: p.amount, reference: number, supplier: supplier!.name }, s);
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'PAYMENT', date: p.paymentDate, period, reference: number, narration: `Supplier payment ${number} to ${supplier!.name}${p.reference ? `, ${p.reference}` : ''}` },
      postingLines,
      'POST',
      { source: PAYMENT_SOURCE, number, rule: foreignCode ? FX_SETTLEMENT_RULE : SUPPLIER_PAYMENT_RULE }
    );
    const [after] = await tx
      .update(supplierPayments)
      .set({ status: 'POSTED', number, journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(supplierPayments.id, id))
      .returning();
    await applyLines(tx, lines, rows, fs, 1);
    const cheque = p.method === 'CHEQUE' ? await issueCheque(tx, session, companyId, after!, supplier!.name) : null;
    await recordPostingEvent(tx, session, companyId, { sourceType: PAYMENT_SOURCE, sourceId: id, eventType: 'SUPPLIER_PAYMENT_POSTED', ruleId: foreignCode ? FX_SETTLEMENT_RULE : SUPPLIER_PAYMENT_RULE, journalId: journal.id });
    await treasuryAudit(tx, session, companyId, 'supplier_payment', id, 'POST', { status: p.status }, { status: 'POSTED', number, journal: journal.number, amount: p.amount, bankAccount: account.code, method: p.method, ...(cheque ? { cheque: cheque.number } : {}) });
    return paymentDto(tx, after!);
  });
}

/** The paying account, provided the session is an active signatory of it within limit on the payment date (D-132). */
async function requireSignatory(tx: Database, session: Session, companyId: string, p: Payment, baseCode: string, scale: number) {
  const { account, gl } = await payingAccount(tx, companyId, p.bankAccountId, baseCode, p.method);
  const signatories = await tx.select().from(bankAccountSignatories).where(eq(bankAccountSignatories.bankAccountId, account.id));
  const signErrors = signatoryErrors(signatories.map(x => ({ userId: x.userId, isActive: x.isActive, validFrom: x.validFrom, validTo: x.validTo, limit: x.signingLimit })), session.user.id, p.amount, p.paymentDate, scale);
  if (signErrors.length) throw forbidden('not_signatory', signErrors.join('; '));
  return { account, gl };
}

/**
 * Hands over a post-dated cheque for an approved cheque payment dated after today (T-19f, D-184): under the release rule (a signatory
 * within limit who neither entered nor approved it) the next leaf is taken as POST_DATED. Nothing posts; the items stay open and
 * reserved by the payment until it is released on or after its date.
 */
export async function issuePostDatedCheque(db: Database, session: Session, companyId: string, id: string) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const p = await getPayment(tx, companyId, id, true);
    const errors = postDatedIssueErrors({ status: p.status, method: p.method, paymentDate: p.paymentDate, inRun: !!p.runId }, today());
    if (await postDatedLeafOf(tx, id)) errors.push('A post-dated cheque is already issued for this payment');
    if (errors.length) throw treasuryRefused(errors);
    if (p.createdBy === session.user.id) throw sodRefused('You entered this payment; a signatory who neither entered nor approved it must issue its cheque (default D-184)');
    if (p.approvedBy === session.user.id) throw sodRefused('You approved this payment; a signatory who neither entered nor approved it must issue its cheque (default D-184)');
    await requireSignatory(tx, session, companyId, p, base.code, base.scale);
    const [supplier] = await tx.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, p.supplierId));
    const cheque = await issuePostDatedLeaf(tx, session, companyId, p, supplier!.name);
    await treasuryAudit(tx, session, companyId, 'supplier_payment', id, 'ISSUE_POST_DATED_CHEQUE', null, { cheque: cheque.number, date: p.paymentDate, amount: p.amount });
    return paymentDto(tx, p);
  });
}

/** Voids the post-dated cheque of an approved payment before it is released (T-19f, D-185); the payment stays approved. */
export async function voidPostDatedCheque(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const p = await getPayment(tx, companyId, id, true);
    if (p.status !== 'APPROVED') throw treasuryRefused([`The payment is ${p.status.toLowerCase()}; a released payment's cheque is voided by reversing the payment (default D-152)`]);
    if (!reason.trim()) throw treasuryRefused(['Say why the cheque is voided']);
    const number = await voidPostDatedLeaf(tx, session, companyId, id, reason.trim());
    await treasuryAudit(tx, session, companyId, 'supplier_payment', id, 'VOID_POST_DATED_CHEQUE', null, { cheque: number, reason: reason.trim() });
    return paymentDto(tx, p);
  });
}

/** The base carrying amount each line of a foreign payment releases (T-19i, D-211), from what the item was booked at and what earlier payments in force already released. */
async function carryingOf(tx: Database, lines: (typeof paymentAllocations.$inferSelect)[], items: OpenItem[], scale: number, baseScale: number) {
  const ids = lines.map(l => l.openItemId);
  const prior = ids.length
    ? await tx
        .select({ openItemId: paymentAllocations.openItemId, total: sql<string>`coalesce(sum(coalesce(${paymentAllocations.baseAmount}, ${paymentAllocations.amount})), 0)::text` })
        .from(paymentAllocations)
        .innerJoin(supplierPayments, eq(supplierPayments.id, paymentAllocations.paymentId))
        .where(and(inArray(paymentAllocations.openItemId, ids), isNull(paymentAllocations.releasedAt), eq(supplierPayments.status, 'POSTED')))
        .groupBy(paymentAllocations.openItemId)
    : [];
  return carryingForLines(
    lines.map(l => {
      const item = items.find(i => i.id === l.openItemId)!;
      return { itemId: l.openItemId, itemAmount: item.amount, itemBase: item.baseAmount, settledAmount: item.settledAmount, settledBase: prior.find(x => x.openItemId === l.openItemId)?.total ?? '0', portion: l.amount };
    }),
    scale,
    baseScale
  );
}

/** Adds (sign 1) or takes back (sign -1) each line on its item; an item is CLOSED exactly when fully settled. */
async function applyLines(tx: Database, lines: (typeof paymentAllocations.$inferSelect)[], items: OpenItem[], scale: number, sign: 1 | -1) {
  for (const l of lines) {
    const item = items.find(i => i.id === l.openItemId)!;
    const change = sign === 1 ? l.amount : subtractDecimal('0', l.amount, scale);
    const next = settle({ amount: item.amount, settled: item.settledAmount }, change, scale);
    await tx.update(apOpenItems).set({ settledAmount: next.settled, status: next.closed ? 'CLOSED' : 'OPEN' }).where(eq(apOpenItems.id, item.id));
  }
}

/** Reverses a posted payment (D-135): its lines are released and its items reopened, then the opposite journal is posted. */
export async function reversePayment(db: Database, session: Session, companyId: string, id: string, reason: string) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const p = await getPayment(tx, companyId, id, true);
    if (p.status !== 'POSTED' || !p.journalId) throw treasuryRefused([`The payment is ${p.status.toLowerCase()}; only a released payment can be reversed`]);
    const lines = await tx.select().from(paymentAllocations).where(and(eq(paymentAllocations.paymentId, id), isNull(paymentAllocations.releasedAt))).for('update');
    const items = lines.length ? await tx.select().from(apOpenItems).where(inArray(apOpenItems.id, lines.map(l => l.openItemId))).for('update') : [];
    if (lines.length) await tx.update(paymentAllocations).set({ releasedAt: new Date() }).where(inArray(paymentAllocations.id, lines.map(l => l.id)));
    await applyLines(tx, lines, items, p.foreignCurrency ? await currencyScaleOf(tx, p.foreignCurrency.trim()) : base.scale, -1);
    const { period, date } = await reversalPeriod(tx, companyId);
    const reversal = await postReversal(tx, session, companyId, await getJournal(tx, companyId, p.journalId), period, date, reason);
    const [after] = await tx.update(supplierPayments).set({ status: 'REVERSED', reversalJournalId: reversal.id, reversalReason: reason }).where(eq(supplierPayments.id, id)).returning();
    await voidChequeOfPayment(tx, session, companyId, id, `Payment ${p.number} reversed: ${reason}`);
    await recordPostingEvent(tx, session, companyId, { sourceType: PAYMENT_SOURCE, sourceId: id, eventType: 'SUPPLIER_PAYMENT_REVERSED', ruleId: SUPPLIER_PAYMENT_RULE, journalId: reversal.id });
    await treasuryAudit(tx, session, companyId, 'supplier_payment', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', journal: reversal.number, reason });
    return paymentDto(tx, after!);
  });
}

/** Cancels a payment not yet released: its creator, or a payment.approve holder. Its lines are released and an open request goes with it. */
export async function cancelPayment(db: Database, session: Session, companyId: string, id: string, reason: string, mayCancelOthers: boolean, viaRun = false) {
  return db.transaction(async tx => {
    const p = await getPayment(tx, companyId, id, true);
    if (p.runId && !viaRun) throw inRun(p);
    if (!(OPEN_STATUSES as readonly string[]).includes(p.status)) throw treasuryRefused([`The payment is ${p.status.toLowerCase()}; only a payment not yet released can be cancelled (reverse a released one)`]);
    if (p.createdBy !== session.user.id && !mayCancelOthers) throw forbidden('not_creator', `Only ${p.createdByLabel}, who entered this payment, or a payment approver can cancel it`);
    if (await postDatedLeafOf(tx, id)) throw treasuryRefused(['A post-dated cheque is out for this payment; void it before cancelling the payment (default D-185)']);
    if (p.approvalRequestId) {
      await tx.update(approvalRequests).set({ status: 'CANCELLED', decidedBy: session.user.id, decidedAt: new Date(), decisionNote: reason }).where(and(eq(approvalRequests.id, p.approvalRequestId), eq(approvalRequests.status, 'PENDING')));
    }
    await tx.update(paymentAllocations).set({ releasedAt: new Date() }).where(and(eq(paymentAllocations.paymentId, id), isNull(paymentAllocations.releasedAt)));
    const [after] = await tx.update(supplierPayments).set({ status: 'CANCELLED' }).where(eq(supplierPayments.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'supplier_payment', id, 'CANCEL', { status: p.status }, { status: 'CANCELLED', reason });
    return paymentDto(tx, after!);
  });
}

export async function listPayments(db: Database, companyId: string, filter: { status?: Payment['status'] | undefined; supplierId?: string | undefined; runId?: string | undefined }) {
  const rows = await db
    .select()
    .from(supplierPayments)
    .where(and(eq(supplierPayments.companyId, companyId), filter.status ? eq(supplierPayments.status, filter.status) : undefined, filter.supplierId ? eq(supplierPayments.supplierId, filter.supplierId) : undefined, filter.runId ? eq(supplierPayments.runId, filter.runId) : undefined))
    .orderBy(desc(supplierPayments.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => paymentDto(db, r)));
}

export const getPaymentDto = async (db: Database, companyId: string, id: string) => paymentDto(db, await getPayment(db, companyId, id));
