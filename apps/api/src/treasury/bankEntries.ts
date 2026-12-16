import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  BANK_CHARGE_RULE,
  BANK_INTEREST_RULE,
  bankEntryErrors,
  bankEntryPostingLines,
  entryAmounts,
  OTHER_RECEIPT_RULE,
  type BankEntryKind,
  type EntryLineInput
} from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { bankAccounts, bankEntries, bankEntryLines, glAccounts, journalLines, pettyCashFunds, taxCodes, treasurySettings } from '../db/schema.ts';
import { conflict, notFound } from '../errors.ts';
import { getJournal, postReversal, postSystemJournal } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { baseCurrencyOf, findPostingEvent, openPeriodFor, recordPostingEvent, reversalPeriod, sodRefused, treasuryAudit, treasuryRefused, yearOf } from './common.ts';
import { insertMatch, unmatched } from './statements.ts';

// Bank entries (plan T-19d, defaults D-158, D-160 to D-162): what the bank took (charges, with input VAT per tax code) or paid
// (interest, no VAT), and money received from someone who is not a customer (other receipts, crediting non-control accounts with
// output VAT). Entered by hand or from an unmatched statement line, posted once by someone other than the creator with a BNK
// (charges, interest) or ORC (other receipts) number, and, when made from a statement line, matched to it at once.

type Entry = typeof bankEntries.$inferSelect;
type EntryLine = typeof bankEntryLines.$inferSelect;

export const ENTRY_SOURCE = 'bank_entry';
const RULES: Record<BankEntryKind, string> = { CHARGE: BANK_CHARGE_RULE, INTEREST: BANK_INTEREST_RULE, OTHER_RECEIPT: OTHER_RECEIPT_RULE };
const SERIES: Record<BankEntryKind, string> = { CHARGE: 'BNK', INTEREST: 'BNK', OTHER_RECEIPT: 'ORC' };
const KIND_LABEL: Record<BankEntryKind, string> = { CHARGE: 'Bank charge', INTEREST: 'Interest', OTHER_RECEIPT: 'Other receipt' };

const isUnique = (error: unknown) => (error as { cause?: { code?: string }; code?: string })?.cause?.code === '23505' || (error as { code?: string })?.code === '23505';

// ---------- treasury settings (D-158) ----------

export async function getTreasurySettings(db: Database, companyId: string) {
  const [row] = await db.select().from(treasurySettings).where(eq(treasurySettings.companyId, companyId));
  const ids = [row?.chargesAccountId, row?.interestAccountId, row?.pettyCashDifferenceAccountId].filter((x): x is string => !!x);
  const gls = ids.length ? await db.select({ id: glAccounts.id, code: glAccounts.code, name: glAccounts.name }).from(glAccounts).where(inArray(glAccounts.id, ids)) : [];
  const of = (id: string | null | undefined) => gls.find(g => g.id === id) ?? null;
  return {
    chargesAccountCode: of(row?.chargesAccountId)?.code ?? null,
    chargesAccountName: of(row?.chargesAccountId)?.name ?? null,
    interestAccountCode: of(row?.interestAccountId)?.code ?? null,
    interestAccountName: of(row?.interestAccountId)?.name ?? null,
    pettyCashDifferenceAccountCode: of(row?.pettyCashDifferenceAccountId)?.code ?? null,
    pettyCashDifferenceAccountName: of(row?.pettyCashDifferenceAccountId)?.name ?? null,
    updatedByLabel: row?.updatedByLabel ?? null,
    updatedAt: row?.updatedAt.toISOString() ?? null
  };
}

/** Postable accounts for treasury settings and other receipts: active, of the company, no header, no control account (D-158, D-162). */
async function checkPostable(db: Database, companyId: string, code: string, what: string) {
  const accounts = await db.select().from(glAccounts).where(eq(glAccounts.companyId, companyId));
  const gl = accounts.find(a => a.code === code);
  if (!gl) return { gl: null, errors: [`${what}: account ${code} does not exist`] };
  const errors: string[] = [];
  if (!gl.isActive) errors.push(`${what}: account ${code} is inactive`);
  if (accounts.some(a => a.parentId === gl.id)) errors.push(`${what}: account ${code} is a header account; choose a posting account`);
  if (gl.controlKind) errors.push(`${what}: account ${code} is a ${gl.controlKind} control account and is posted only from its sub-ledger`);
  return { gl, errors };
}

async function postableAccount(db: Database, companyId: string, code: string, what: string) {
  const { gl, errors } = await checkPostable(db, companyId, code, what);
  if (errors.length) throw treasuryRefused(errors);
  return gl!;
}

/**
 * Sets the bank charges, interest income and petty cash difference accounts (bank.manage; D-158, D-173). Each may be left as it is;
 * none is ever invented.
 */
export async function putTreasurySettings(
  db: Database,
  session: Session,
  companyId: string,
  input: { chargesAccountCode?: string | undefined; interestAccountCode?: string | undefined; pettyCashDifferenceAccountCode?: string | undefined }
) {
  return db.transaction(async tx => {
    const before = await getTreasurySettings(tx, companyId);
    const [current] = await tx.select().from(treasurySettings).where(eq(treasurySettings.companyId, companyId)).for('update');
    const charges = input.chargesAccountCode ? (await postableAccount(tx, companyId, input.chargesAccountCode, 'Bank charges account')).id : (current?.chargesAccountId ?? null);
    const interest = input.interestAccountCode ? (await postableAccount(tx, companyId, input.interestAccountCode, 'Interest income account')).id : (current?.interestAccountId ?? null);
    const difference = input.pettyCashDifferenceAccountCode
      ? (await postableAccount(tx, companyId, input.pettyCashDifferenceAccountCode, 'Petty cash difference account')).id
      : (current?.pettyCashDifferenceAccountId ?? null);
    const values = { chargesAccountId: charges, interestAccountId: interest, pettyCashDifferenceAccountId: difference, updatedBy: session.user.id, updatedByLabel: session.actorLabel, updatedAt: new Date() };
    if (current) await tx.update(treasurySettings).set(values).where(eq(treasurySettings.companyId, companyId));
    else await tx.insert(treasurySettings).values({ companyId, tenantId: session.tenantId, ...values });
    const after = await getTreasurySettings(tx, companyId);
    await treasuryAudit(tx, session, companyId, 'treasury_settings', companyId, current ? 'UPDATE' : 'CREATE', before, after);
    return after;
  });
}

// ---------- entries ----------

export interface EntryInput {
  kind: BankEntryKind;
  bankAccountId: string;
  entryDate?: string | undefined;
  reference?: string | undefined;
  /** Book an unmatched statement line (D-160, D-162): its account, date, reference and amount are taken from the line. */
  fromStatementLineId?: string | undefined;
  lines: { accountCode?: string | undefined; description: string; net: string; taxCode?: string | undefined }[];
}

async function entryDto(db: Database, e: Entry) {
  const [account] = await db.select({ code: bankAccounts.code, name: bankAccounts.name }).from(bankAccounts).where(eq(bankAccounts.id, e.bankAccountId));
  const lines = await db.select().from(bankEntryLines).where(eq(bankEntryLines.entryId, e.id)).orderBy(asc(bankEntryLines.lineNo));
  const gls = lines.length ? await db.select({ id: glAccounts.id, code: glAccounts.code, name: glAccounts.name }).from(glAccounts).where(inArray(glAccounts.id, lines.map(l => l.accountId))) : [];
  const taxIds = lines.map(l => l.taxCodeId).filter((x): x is string => !!x);
  const taxes = taxIds.length ? await db.select({ id: taxCodes.id, code: taxCodes.code }).from(taxCodes).where(inArray(taxCodes.id, taxIds)) : [];
  return {
    id: e.id,
    number: e.number,
    kind: e.kind,
    bankAccountId: e.bankAccountId,
    bankAccountCode: account?.code ?? '',
    bankAccountName: account?.name ?? '',
    entryDate: e.entryDate,
    currency: e.currency.trim(),
    netAmount: e.netAmount,
    vatAmount: e.vatAmount,
    amount: e.amount,
    reference: e.reference,
    statementLineId: e.statementLineId,
    status: e.status,
    createdBy: e.createdBy,
    createdByLabel: e.createdByLabel,
    postedByLabel: e.postedByLabel,
    postedAt: e.postedAt?.toISOString() ?? null,
    journalId: e.journalId,
    reversalJournalId: e.reversalJournalId,
    reason: e.reason,
    createdAt: e.createdAt.toISOString(),
    lines: lines.map((l: EntryLine) => ({
      lineNo: l.lineNo,
      accountCode: gls.find(g => g.id === l.accountId)?.code ?? '',
      accountName: gls.find(g => g.id === l.accountId)?.name ?? '',
      description: l.description,
      netAmount: l.netAmount,
      taxCode: taxes.find(t => t.id === l.taxCodeId)?.code ?? null,
      vatRate: l.vatRate,
      vatAmount: l.vatAmount
    }))
  };
}

export async function getEntry(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(bankEntries).where(and(eq(bankEntries.id, id), eq(bankEntries.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Bank entry');
  return row;
}

export const getEntryDto = async (db: Database, companyId: string, id: string) => entryDto(db, await getEntry(db, companyId, id));

export async function listEntries(db: Database, companyId: string, filter: { status?: Entry['status'] | undefined; bankAccountId?: string | undefined }) {
  const rows = await db
    .select()
    .from(bankEntries)
    .where(and(eq(bankEntries.companyId, companyId), filter.status ? eq(bankEntries.status, filter.status) : undefined, filter.bankAccountId ? eq(bankEntries.bankAccountId, filter.bankAccountId) : undefined))
    .orderBy(desc(bankEntries.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => entryDto(db, r)));
}

/**
 * Enters a draft bank entry. Charges need a tax code on every line (default none, D-161); interest carries no VAT; other receipts
 * credit a chosen non-control account. Charges and interest are refused until the treasury settings name their account (D-158).
 */
export async function createEntry(db: Database, session: Session, companyId: string, input: EntryInput) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const [account] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.companyId, companyId)));
    if (!account) throw notFound('Bank account');
    const errors: string[] = [];
    if (account.status !== 'ACTIVE') errors.push(`${account.code} is closed`);
    if (account.currency.trim() !== base.code) errors.push(`Bank entries are in ${base.code} only for now (default D-167)`);
    const [fund] = await tx.select({ code: pettyCashFunds.code }).from(pettyCashFunds).where(and(eq(pettyCashFunds.bankAccountId, account.id), eq(pettyCashFunds.status, 'ACTIVE')));
    if (fund) errors.push(`${account.code} carries petty cash fund ${fund.code} and is used only for petty cash (default D-175)`);
    let date = input.entryDate;
    let reference = input.reference ?? '';
    let lineAmount: string | undefined;
    if (input.fromStatementLineId) {
      const open = await unmatched(tx, companyId, account.id);
      const line = open.statementLines.find(l => l.id === input.fromStatementLineId);
      if (!line) throw treasuryRefused(['The statement line is not an unmatched line of this account']);
      date = line.bookingDate;
      reference = input.reference || line.reference || line.description;
      lineAmount = line.amount;
    }
    if (!date) errors.push('Give the date of the entry');
    const settings = await tx.select().from(treasurySettings).where(eq(treasurySettings.companyId, companyId));
    const setting = input.kind === 'CHARGE' ? settings[0]?.chargesAccountId : input.kind === 'INTEREST' ? settings[0]?.interestAccountId : null;
    if (input.kind !== 'OTHER_RECEIPT' && !setting) errors.push(`The ${input.kind === 'CHARGE' ? 'bank charges expense' : 'interest income'} account is not set in the treasury settings; a bank.manage holder must choose it first (default D-158)`);
    const taxes = await tx.select().from(taxCodes).where(eq(taxCodes.companyId, companyId));
    const resolved = await Promise.all(
      input.lines.map(async (l, i) => {
        const where = `Line ${i + 1}`;
        let taxId: string | null = null;
        let vatRate = '0';
        if (input.kind === 'CHARGE' && !l.taxCode) errors.push(`${where}: choose the tax code of the charge (default D-161)`);
        if (input.kind === 'INTEREST' && l.taxCode) errors.push(`${where}: interest carries no VAT (default D-160)`);
        if (l.taxCode && input.kind !== 'INTEREST') {
          const tax = taxes.find(t => t.code === l.taxCode);
          if (!tax) errors.push(`${where}: tax code ${l.taxCode} does not exist`);
          else if (date && (!tax.isActive || tax.effectiveFrom > date || (tax.effectiveTo !== null && tax.effectiveTo < date))) errors.push(`${where}: tax code ${tax.code} is not in force on ${date}`);
          else if (tax.treatment === 'REVERSE_CHARGE') errors.push(`${where}: reverse-charge tax codes are not supported here`);
          else {
            const vatAccount = input.kind === 'CHARGE' ? tax.inputAccountId : tax.outputAccountId;
            if (tax.rate && Number(tax.rate) !== 0 && !vatAccount) errors.push(`${where}: tax code ${tax.code} has no ${input.kind === 'CHARGE' ? 'input' : 'output'} VAT account`);
            taxId = tax.id;
            vatRate = tax.rate ?? '0';
          }
        }
        let accountId = setting ?? '';
        if (input.kind === 'OTHER_RECEIPT') {
          if (!l.accountCode) errors.push(`${where}: choose the account the receipt is credited to`);
          else {
            const checked = await checkPostable(tx, companyId, l.accountCode, where);
            errors.push(...checked.errors);
            if (!checked.errors.length) accountId = checked.gl!.id;
          }
        }
        return { accountId, description: l.description, net: l.net, taxId, vatRate };
      })
    );
    const domainLines: EntryLineInput[] = resolved.map(l => ({ accountCode: l.accountId || undefined, description: l.description, net: l.net, vatRate: l.vatRate }));
    errors.push(...bankEntryErrors(input.kind, domainLines, s, lineAmount));
    if (errors.length) throw treasuryRefused([...new Set(errors)]);
    const amounts = entryAmounts(domainLines, s);
    let entry: Entry;
    try {
      [entry] = (await tx
        .insert(bankEntries)
        .values({
          tenantId: session.tenantId,
          companyId,
          kind: input.kind,
          bankAccountId: account.id,
          entryDate: date!,
          currency: base.code,
          netAmount: amounts.net,
          vatAmount: amounts.vat,
          amount: amounts.total,
          reference,
          statementLineId: input.fromStatementLineId ?? null,
          createdBy: session.user.id,
          createdByLabel: session.actorLabel
        })
        .returning()) as [Entry];
    } catch (error) {
      if (isUnique(error)) throw conflict('statement_line_booked', 'This statement line is already booked by another entry');
      throw error;
    }
    await tx.insert(bankEntryLines).values(
      resolved.map((l, i) => ({ tenantId: session.tenantId, companyId, entryId: entry.id, lineNo: i + 1, accountId: l.accountId, description: l.description.trim(), netAmount: amounts.lines[i]!.net, taxCodeId: l.taxId, vatRate: l.vatRate, vatAmount: amounts.lines[i]!.vat }))
    );
    const dto = await entryDto(tx, entry);
    await treasuryAudit(tx, session, companyId, 'bank_entry', entry.id, 'CREATE', null, { ...dto, bankAccount: account.code });
    return dto;
  });
}

/**
 * Posts a draft entry once (D-160 to D-162), by a bank.entry holder other than its creator: the BNK or ORC number, the journal in
 * the open period of its date, and, when made from a statement line, the match of that line with the entry's bank line.
 */
export async function postEntry(db: Database, session: Session, companyId: string, id: string) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const e = await getEntry(tx, companyId, id, true);
    if (await findPostingEvent(tx, companyId, ENTRY_SOURCE, id, 'BANK_ENTRY_POSTED')) return entryDto(tx, e);
    if (e.status !== 'DRAFT') throw treasuryRefused([`The entry is ${e.status.toLowerCase()}; only a draft can be posted`]);
    if (e.createdBy === session.user.id) throw sodRefused('You entered this bank entry; someone else who may enter bank entries must post it (default D-160)');
    const [account] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, e.bankAccountId));
    if (account!.status !== 'ACTIVE') throw treasuryRefused([`${account!.code} is closed`]);
    const lines = await tx.select().from(bankEntryLines).where(eq(bankEntryLines.entryId, id)).orderBy(asc(bankEntryLines.lineNo));
    const kind = e.kind as BankEntryKind;
    if (kind !== 'OTHER_RECEIPT') {
      const [settings] = await tx.select().from(treasurySettings).where(eq(treasurySettings.companyId, companyId));
      const setting = kind === 'CHARGE' ? settings?.chargesAccountId : settings?.interestAccountId;
      if (lines.some(l => l.accountId !== setting)) throw treasuryRefused(['The treasury settings changed after the entry was made; cancel it and enter it again (default D-158)']);
    }
    let statementLine: { id: string; amount: string } | null = null;
    if (e.statementLineId) {
      const open = await unmatched(tx, companyId, account!.id);
      const line = open.statementLines.find(l => l.id === e.statementLineId);
      if (!line) throw treasuryRefused(['The statement line has been matched since the entry was made; cancel the entry']);
      statementLine = { id: line.id, amount: line.amount };
    }
    const period = await openPeriodFor(tx, companyId, e.entryDate);
    const gls = await tx.select({ id: glAccounts.id, code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.companyId, companyId));
    const codeOf = (glId: string | null | undefined) => gls.find(g => g.id === glId)?.code ?? null;
    const taxIds = lines.map(l => l.taxCodeId).filter((x): x is string => !!x);
    const taxes = taxIds.length ? await tx.select().from(taxCodes).where(inArray(taxCodes.id, taxIds)) : [];
    const number = await allocateNumber(tx, companyId, SERIES[kind], yearOf(e.entryDate));
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'BANK_ENTRY', date: e.entryDate, period, reference: number, narration: `${KIND_LABEL[kind]} ${number} on ${account!.code}${e.reference ? `, ${e.reference}` : ''}` },
      bankEntryPostingLines(
        kind,
        {
          bankAccountCode: codeOf(account!.glAccountId)!,
          reference: number,
          lines: lines.map(l => {
            const tax = taxes.find(t => t.id === l.taxCodeId);
            return { accountCode: codeOf(l.accountId)!, description: l.description, net: l.netAmount, vat: l.vatAmount, vatAccountCode: codeOf(kind === 'CHARGE' ? tax?.inputAccountId : tax?.outputAccountId) };
          })
        },
        s
      ),
      'POST',
      { source: ENTRY_SOURCE, number, rule: RULES[kind] }
    );
    if (statementLine) {
      const [bankLine] = await tx.select({ id: journalLines.id }).from(journalLines).where(and(eq(journalLines.entryId, journal.id), eq(journalLines.accountId, account!.glAccountId)));
      const signed = kind === 'CHARGE' ? `-${e.amount}` : e.amount;
      try {
        await insertMatch(tx, session, companyId, account!.id, 'MANUAL', [{ id: statementLine.id, amount: statementLine.amount }], [{ id: bankLine!.id, amount: signed }]);
      } catch (error) {
        if (isUnique(error)) throw conflict('line_already_matched', 'The statement line has just been matched by someone else');
        throw error;
      }
    }
    const [after] = await tx
      .update(bankEntries)
      .set({ status: 'POSTED', number, journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(bankEntries.id, id))
      .returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: ENTRY_SOURCE, sourceId: id, eventType: 'BANK_ENTRY_POSTED', ruleId: RULES[kind], journalId: journal.id });
    await treasuryAudit(tx, session, companyId, 'bank_entry', id, 'POST', { status: e.status }, { status: 'POSTED', number, journal: journal.number, amount: e.amount, bankAccount: account!.code, matchedStatementLine: statementLine?.id ?? null });
    return entryDto(tx, after!);
  });
}

/** Reverses a posted entry once; refused while its bank line is matched on a statement (undo the match first, D-144). */
export async function reverseEntry(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const e = await getEntry(tx, companyId, id, true);
    if (e.status !== 'POSTED' || !e.journalId) throw treasuryRefused([`The entry is ${e.status.toLowerCase()}; only a posted entry can be reversed`]);
    const { period, date } = await reversalPeriod(tx, companyId);
    const reversal = await postReversal(tx, session, companyId, await getJournal(tx, companyId, e.journalId), period, date, reason);
    const [after] = await tx.update(bankEntries).set({ status: 'REVERSED', reversalJournalId: reversal.id, reason }).where(eq(bankEntries.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: ENTRY_SOURCE, sourceId: id, eventType: 'BANK_ENTRY_REVERSED', ruleId: RULES[e.kind as BankEntryKind], journalId: reversal.id });
    await treasuryAudit(tx, session, companyId, 'bank_entry', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', journal: reversal.number, reason });
    return entryDto(tx, after!);
  });
}

/** Cancels a draft: its creator, or another bank.entry holder. The statement line it was made from is free again. */
export async function cancelEntry(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const e = await getEntry(tx, companyId, id, true);
    if (e.status !== 'DRAFT') throw treasuryRefused([`The entry is ${e.status.toLowerCase()}; only a draft can be cancelled (reverse a posted one)`]);
    const [after] = await tx.update(bankEntries).set({ status: 'CANCELLED', reason }).where(eq(bankEntries.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'bank_entry', id, 'CANCEL', { status: e.status }, { status: 'CANCELLED', reason });
    return entryDto(tx, after!);
  });
}
