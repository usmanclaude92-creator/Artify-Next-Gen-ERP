import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { maskAccountNumber, normalizeDecimal, compareDecimal } from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { bankAccountSignatories, bankAccounts, banks, glAccounts, supplierPayments } from '../db/schema.ts';
import { conflict, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, treasuryAudit, treasuryRefused } from './common.ts';

// Banks, bank accounts and signatories (plan T-19a, defaults D-129, D-131, D-136). A bank account is linked to exactly one GL
// posting account of the company, which becomes a BANK control account: from then on only supplier payments and customer receipts
// post to it (and their reversals). Account numbers are kept whole but shown and audited masked to their last four characters.

type Bank = typeof banks.$inferSelect;
type BankAccount = typeof bankAccounts.$inferSelect;
type Signatory = typeof bankAccountSignatories.$inferSelect;

const isUnique = (error: unknown) => (error as { cause?: { code?: string }; code?: string })?.cause?.code === '23505' || (error as { code?: string })?.code === '23505';

/** A member's name, for a company in the caller's scope (migration 0037 helper); null when the user is not a member. */
export async function memberName(db: Database, userId: string, companyId: string): Promise<string | null> {
  const result = await db.execute(sql`select treasury_member_name(${userId}::uuid, ${companyId}::uuid) as name`);
  const rows = (result as unknown as { rows: { name: string | null }[] }).rows;
  return rows[0]?.name ?? null;
}

export const bankDto = (b: Bank) => ({ id: b.id, code: b.code, name: b.name, swiftCode: b.swiftCode, country: b.country, isActive: b.isActive, createdByLabel: b.createdByLabel });

export async function listBanks(db: Database, companyId: string) {
  return (await db.select().from(banks).where(eq(banks.companyId, companyId)).orderBy(asc(banks.code))).map(bankDto);
}

export async function createBank(db: Database, session: Session, companyId: string, input: { code: string; name: string; swiftCode?: string | undefined; country?: string | undefined }) {
  return db.transaction(async tx => {
    try {
      const [b] = await tx
        .insert(banks)
        .values({ tenantId: session.tenantId, companyId, code: input.code, name: input.name, swiftCode: input.swiftCode ?? '', country: input.country ?? '', createdBy: session.user.id, createdByLabel: session.actorLabel })
        .returning();
      const dto = bankDto(b!);
      await treasuryAudit(tx, session, companyId, 'bank', b!.id, 'CREATE', null, dto);
      return dto;
    } catch (error) {
      if (isUnique(error)) throw conflict('bank_exists', `A bank with code ${input.code} already exists in this company`);
      throw error;
    }
  });
}

export async function bankAccountDto(db: Database, a: BankAccount) {
  const [bank] = a.bankId ? await db.select().from(banks).where(eq(banks.id, a.bankId)) : [];
  const [gl] = await db.select().from(glAccounts).where(eq(glAccounts.id, a.glAccountId));
  const sigs = await db.select().from(bankAccountSignatories).where(eq(bankAccountSignatories.bankAccountId, a.id)).orderBy(asc(bankAccountSignatories.createdAt));
  return {
    id: a.id,
    code: a.code,
    name: a.name,
    kind: a.kind,
    bankId: a.bankId,
    bankName: bank?.name ?? '',
    accountNumberMasked: maskAccountNumber(a.accountNumber),
    ibanMasked: maskAccountNumber(a.iban),
    currency: a.currency.trim(),
    glAccountCode: gl?.code ?? '',
    glAccountName: gl?.name ?? '',
    status: a.status,
    createdByLabel: a.createdByLabel,
    signatories: sigs.map(signatoryDto)
  };
}

const signatoryDto = (s: Signatory) => ({ id: s.id, userId: s.userId, userName: s.userLabel, signingLimit: s.signingLimit, validFrom: s.validFrom, validTo: s.validTo, isActive: s.isActive, createdByLabel: s.createdByLabel });

export async function getBankAccount(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(bankAccounts).where(and(eq(bankAccounts.id, id), eq(bankAccounts.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Bank account');
  return row;
}

export async function listBankAccounts(db: Database, companyId: string) {
  const rows = await db.select().from(bankAccounts).where(eq(bankAccounts.companyId, companyId)).orderBy(asc(bankAccounts.code));
  return Promise.all(rows.map(r => bankAccountDto(db, r)));
}

export const getBankAccountDto = async (db: Database, companyId: string, id: string) => bankAccountDto(db, await getBankAccount(db, companyId, id));

export interface BankAccountInput {
  /** BANK (default) or CASH (T-19d, D-163): a cash account has no bank, number or IBAN. */
  kind?: 'BANK' | 'CASH' | undefined;
  bankId?: string | undefined;
  code: string;
  name: string;
  accountNumber?: string | undefined;
  iban?: string | undefined;
  glAccountCode: string;
}

/**
 * Opens a bank account on a GL posting account (D-129): an active, reconcilable asset account of the company in its base currency
 * (D-138, foreign-currency bank accounts come later), not a header, not a control account and not used by another bank account.
 * The GL account is marked BANK in the same transaction.
 */
export async function createBankAccount(db: Database, session: Session, companyId: string, input: BankAccountInput) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const kind = input.kind ?? 'BANK';
    if (kind === 'CASH' && (input.bankId || input.accountNumber?.trim() || input.iban?.trim())) throw treasuryRefused(['A cash account has no bank, account number or IBAN (default D-163)']);
    if (kind === 'BANK' && !input.bankId) throw treasuryRefused(['Choose the bank of the account']);
    const [bank] = kind === 'BANK' ? await tx.select().from(banks).where(and(eq(banks.id, input.bankId!), eq(banks.companyId, companyId))) : [null];
    if (kind === 'BANK' && !bank) throw notFound('Bank');
    const accounts = await tx.select().from(glAccounts).where(eq(glAccounts.companyId, companyId));
    const gl = accounts.find(a => a.code === input.glAccountCode);
    const where = `Account ${input.glAccountCode}`;
    if (!gl) throw treasuryRefused([`${where} does not exist`]);
    const errors: string[] = [];
    if (bank && !bank.isActive) errors.push(`${bank.name} is inactive`);
    if (!gl.isActive) errors.push(`${where} is inactive`);
    if (accounts.some(c => c.parentId === gl.id)) errors.push(`${where} is a header account; choose a posting account`);
    if (gl.accountClass !== 'ASSET' || !gl.isReconcilable) errors.push(`${where} is not a bank or cash account (an active, reconcilable asset account)`);
    if (gl.controlKind === 'BANK') errors.push(`${where} already belongs to a bank account (default D-129: one GL account per bank account)`);
    else if (gl.controlKind) errors.push(`${where} is a control account`);
    if ((gl.currency?.trim() ?? base.code) !== base.code) errors.push(`${where} is kept in ${gl.currency!.trim()}; bank accounts are in ${base.code} only for now (default D-138)`);
    if (kind === 'BANK' && (input.accountNumber ?? '').replace(/\s+/g, '').length < 4) errors.push('The account number must have at least four characters');
    if (errors.length) throw treasuryRefused(errors);
    let a: BankAccount;
    try {
      [a] = (await tx
        .insert(bankAccounts)
        .values({ tenantId: session.tenantId, companyId, kind, bankId: bank?.id ?? null, code: input.code, name: input.name, accountNumber: (input.accountNumber ?? '').trim(), iban: (input.iban ?? '').trim(), currency: base.code, glAccountId: gl.id, createdBy: session.user.id, createdByLabel: session.actorLabel })
        .returning()) as [BankAccount];
    } catch (error) {
      if (isUnique(error)) throw conflict('bank_account_exists', `Bank account ${input.code} or a bank account on ${where} already exists`);
      throw error;
    }
    await tx.update(glAccounts).set({ controlKind: 'BANK' }).where(eq(glAccounts.id, gl.id));
    const dto = await bankAccountDto(tx, a);
    await treasuryAudit(tx, session, companyId, 'bank_account', a.id, 'CREATE', null, { ...dto, glMarkedBank: gl.code });
    return dto;
  });
}

/** Closes a bank account (D-129): no payment from it may still be waiting; it is never reopened and its GL account stays BANK. */
export async function closeBankAccount(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const a = await getBankAccount(tx, companyId, id, true);
    if (a.status === 'CLOSED') throw treasuryRefused([`${a.code} is already closed`]);
    const [waiting] = await tx.select({ id: supplierPayments.id }).from(supplierPayments).where(and(eq(supplierPayments.bankAccountId, id), inArray(supplierPayments.status, ['DRAFT', 'SUBMITTED', 'APPROVED']))).limit(1);
    if (waiting) throw treasuryRefused([`${a.code} has payments that are not yet released or cancelled`]);
    const [after] = await tx.update(bankAccounts).set({ status: 'CLOSED' }).where(eq(bankAccounts.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'bank_account', id, 'CLOSE', { status: a.status }, { status: 'CLOSED', reason });
    return bankAccountDto(tx, after!);
  });
}

/**
 * Adds a signatory (D-131): a user of the tenant who may release payments from this account up to the signing limit, from a date.
 * Nobody adds themselves. The releaser must also hold payment.release in the company when the payment is released.
 */
export async function addSignatory(db: Database, session: Session, companyId: string, accountId: string, input: { userId: string; signingLimit: string; validFrom: string; validTo?: string | undefined }) {
  const base = await baseCurrencyOf(db, companyId);
  return db.transaction(async tx => {
    const a = await getBankAccount(tx, companyId, accountId, true);
    const errors: string[] = [];
    if (a.status !== 'ACTIVE') errors.push(`${a.code} is closed`);
    if (input.userId === session.user.id) errors.push('You cannot make yourself a signatory (default D-131)');
    if (compareDecimal(input.signingLimit, '0', base.scale) <= 0) errors.push('The signing limit must be positive');
    if (input.validTo && input.validTo < input.validFrom) errors.push('The end date is before the start date');
    const name = await memberName(tx, input.userId, companyId);
    if (!name) errors.push('The user is not a member of this company');
    if (errors.length) throw treasuryRefused(errors);
    const [s] = await tx
      .insert(bankAccountSignatories)
      .values({ tenantId: session.tenantId, companyId, bankAccountId: a.id, userId: input.userId, signingLimit: normalizeDecimal(input.signingLimit, base.scale), validFrom: input.validFrom, validTo: input.validTo ?? null, userLabel: name!, createdBy: session.user.id, createdByLabel: session.actorLabel })
      .returning();
    const dto = signatoryDto(s!);
    await treasuryAudit(tx, session, companyId, 'bank_account_signatory', s!.id, 'CREATE', null, { ...dto, bankAccount: a.code });
    return dto;
  });
}

/** Ends a signatory's authority; it is kept for the record and never reactivated (add a new one instead). */
export async function deactivateSignatory(db: Database, session: Session, companyId: string, accountId: string, signatoryId: string, reason: string) {
  return db.transaction(async tx => {
    const a = await getBankAccount(tx, companyId, accountId);
    const [s] = await tx.select().from(bankAccountSignatories).where(and(eq(bankAccountSignatories.id, signatoryId), eq(bankAccountSignatories.bankAccountId, a.id))).for('update');
    if (!s) throw notFound('Signatory');
    if (!s.isActive) throw treasuryRefused(['The signatory is already inactive']);
    const [after] = await tx.update(bankAccountSignatories).set({ isActive: false }).where(eq(bankAccountSignatories.id, s.id)).returning();
    await treasuryAudit(tx, session, companyId, 'bank_account_signatory', s.id, 'DEACTIVATE', { isActive: true }, { isActive: false, reason, bankAccount: a.code });
    return signatoryDto(after!);
  });
}
