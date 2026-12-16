import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  canTreasury,
  compareDecimal,
  countDifferencePostingLines,
  countResult,
  entryAmounts,
  fundCloseBlockers,
  normalizeDecimal,
  PETTY_CASH_COUNT_RULE,
  PETTY_CASH_VOUCHER_RULE,
  subtractDecimal,
  sumDecimal,
  voucherErrors,
  voucherPostingLines,
  type VoucherLineInput
} from '@artify/domain';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { bankAccounts, bankTransfers, financeDimensions, glAccounts, pettyCashCounts, pettyCashFunds, pettyCashVoucherLines, pettyCashVouchers, taxCodes, treasurySettings } from '../db/schema.ts';
import { conflict, forbidden, notFound } from '../errors.ts';
import { getJournal, postReversal, postSystemJournal } from '../finance/ledger.ts';
import type { Session } from '../session.ts';
import { memberName } from './banks.ts';
import { baseCurrencyOf, findPostingEvent, openPeriodFor, recordPostingEvent, reversalPeriod, sodRefused, today, treasuryAudit, treasuryRefused, yearOf } from './common.ts';
import { insertTransfer, transferDto } from './transfers.ts';

// Petty cash (plan T-19e, docs/adr/0008-t19-banking-treasury-plan.md section 25, defaults D-168 to D-177). A fund sits on one CASH
// account with one custodian. The custodian enters vouchers (payee, receipt, expense lines with a tax code) and counts the cash;
// someone else who may post petty cash posts the vouchers (rule TR-PC-1, PCV number) and signs off the counts (a difference posts
// under rule TR-PC-3 with a PCD number). Replenishment is a T-19d transfer into the fund for exactly the posted vouchers not yet
// replenished, approved and released as any transfer. The database (migration 0045) refuses the same things if the API is bypassed.

type Fund = typeof pettyCashFunds.$inferSelect;
type Voucher = typeof pettyCashVouchers.$inferSelect;
type Count = typeof pettyCashCounts.$inferSelect;

export const VOUCHER_SOURCE = 'petty_cash_voucher';
export const COUNT_SOURCE = 'petty_cash_count';
const LIVE_TRANSFER = ['DRAFT', 'SUBMITTED', 'APPROVED', 'POSTED'];
const OPEN_TRANSFER = ['DRAFT', 'SUBMITTED', 'APPROVED'];

const isUnique = (error: unknown) => (error as { cause?: { code?: string }; code?: string })?.cause?.code === '23505' || (error as { code?: string })?.code === '23505';

/** Posted balance of a GL account (all posted journals, as the database helper of migration 0045 computes it). */
async function glBalance(db: Database, glAccountId: string, scale: number) {
  const result = await db.execute(sql`select petty_cash_gl_balance(${glAccountId}::uuid)::text as balance`);
  return normalizeDecimal((result as unknown as { rows: { balance: string }[] }).rows[0]?.balance ?? '0', scale);
}

async function fundAccount(db: Database, f: Fund) {
  const [account] = await db.select().from(bankAccounts).where(eq(bankAccounts.id, f.bankAccountId));
  return account!;
}

/** The figures of a fund: GL balance, vouchers submitted (cash spoken for), posted and not yet replenished, the open replenishment. */
async function fundFigures(db: Database, f: Fund, scale: number) {
  const account = await fundAccount(db, f);
  const balance = await glBalance(db, account.glAccountId, scale);
  const vouchers = await db.select().from(pettyCashVouchers).where(eq(pettyCashVouchers.fundId, f.id));
  const transfers = await db.select().from(bankTransfers).where(eq(bankTransfers.pettyCashFundId, f.id));
  const live = new Set(transfers.filter(t => LIVE_TRANSFER.includes(t.status)).map(t => t.id));
  const submitted = sumDecimal(vouchers.filter(v => v.status === 'SUBMITTED').map(v => v.amount), scale);
  const unreplenished = vouchers.filter(v => v.status === 'POSTED' && (!v.replenishmentTransferId || !live.has(v.replenishmentTransferId)));
  const open = transfers.find(t => OPEN_TRANSFER.includes(t.status)) ?? null;
  return { account, balance, submitted, unreplenished, open, openVouchers: vouchers.filter(v => v.status === 'DRAFT' || v.status === 'SUBMITTED').length };
}

async function fundDto(db: Database, f: Fund) {
  const base = await baseCurrencyOf(db, f.companyId);
  const s = base.scale;
  const fig = await fundFigures(db, f, s);
  const [gl] = await db.select({ code: glAccounts.code, name: glAccounts.name }).from(glAccounts).where(eq(glAccounts.id, fig.account.glAccountId));
  return {
    id: f.id,
    code: f.code,
    name: f.name,
    bankAccountId: f.bankAccountId,
    bankAccountCode: fig.account.code,
    bankAccountName: fig.account.name,
    glAccountCode: gl?.code ?? '',
    glAccountName: gl?.name ?? '',
    currency: fig.account.currency.trim(),
    custodianId: f.custodianId,
    custodianLabel: f.custodianLabel,
    imprestAmount: f.imprestAmount,
    voucherLimit: f.voucherLimit,
    status: f.status,
    glBalance: fig.balance,
    submittedAmount: fig.submitted,
    availableAmount: subtractDecimal(fig.balance, fig.submitted, s),
    unreplenishedAmount: sumDecimal(fig.unreplenished.map(v => v.amount), s),
    unreplenishedCount: fig.unreplenished.length,
    openReplenishment: fig.open ? { id: fig.open.id, number: fig.open.number, status: fig.open.status, amount: fig.open.amount, createdByLabel: fig.open.createdByLabel } : null,
    createdByLabel: f.createdByLabel,
    updatedByLabel: f.updatedByLabel,
    updatedAt: f.updatedAt?.toISOString() ?? null,
    closedAt: f.closedAt?.toISOString() ?? null,
    reason: f.reason,
    createdAt: f.createdAt.toISOString()
  };
}

export async function getFund(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(pettyCashFunds).where(and(eq(pettyCashFunds.id, id), eq(pettyCashFunds.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Petty cash fund');
  return row;
}

export const getFundDto = async (db: Database, companyId: string, id: string) => fundDto(db, await getFund(db, companyId, id));

export async function listFunds(db: Database, companyId: string) {
  const rows = await db.select().from(pettyCashFunds).where(eq(pettyCashFunds.companyId, companyId)).orderBy(asc(pettyCashFunds.code));
  return Promise.all(rows.map(r => fundDto(db, r)));
}

export interface FundInput {
  code: string;
  name: string;
  bankAccountId: string;
  custodianId: string;
  imprestAmount: string;
  voucherLimit: string;
}

function amountErrors(imprest: string, limit: string, s: number) {
  const errors: string[] = [];
  if (compareDecimal(imprest, '0', s) <= 0) errors.push('The imprest amount must be positive');
  if (compareDecimal(limit, '0', s) <= 0) errors.push('The voucher limit must be positive');
  if (compareDecimal(limit, imprest, s) > 0) errors.push('The voucher limit cannot be above the imprest amount (default D-169)');
  return errors;
}

/**
 * Sets up a fund (bank.manage; D-168, D-169) on an active CASH account of the company that carries no fund, with a custodian who
 * is a member of the company. The custodian's role is checked whenever they act (deviation 1 in ADR section 26). The account's
 * existing balance is not posted or changed (D-176).
 */
export async function createFund(db: Database, session: Session, companyId: string, input: FundInput) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const [account] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.companyId, companyId)));
    if (!account) throw notFound('Bank account');
    const errors: string[] = [];
    if (account.kind !== 'CASH') errors.push(`${account.code} is a bank account; a petty cash fund is kept on a cash account (default D-168)`);
    if (account.status !== 'ACTIVE') errors.push(`${account.code} is closed`);
    if (account.currency.trim() !== base.code) errors.push(`Petty cash is in ${base.code} only for now (default D-177)`);
    const imprest = normalizeDecimal(input.imprestAmount, s);
    const limit = normalizeDecimal(input.voucherLimit, s);
    errors.push(...amountErrors(imprest, limit, s));
    const custodian = await memberName(tx, input.custodianId, companyId);
    if (!custodian) errors.push('The custodian must be a member of this company (default D-168)');
    if (errors.length) throw treasuryRefused(errors);
    let f: Fund;
    try {
      [f] = (await tx
        .insert(pettyCashFunds)
        .values({ tenantId: session.tenantId, companyId, code: input.code, name: input.name, bankAccountId: account.id, custodianId: input.custodianId, custodianLabel: custodian!, imprestAmount: imprest, voucherLimit: limit, createdBy: session.user.id, createdByLabel: session.actorLabel })
        .returning()) as [Fund];
    } catch (error) {
      if (isUnique(error)) throw conflict('fund_exists', `A fund with code ${input.code} exists, or ${account.code} already carries a fund (default D-168)`);
      throw error;
    }
    const dto = await fundDto(tx, f);
    await treasuryAudit(tx, session, companyId, 'petty_cash_fund', f.id, 'CREATE', null, { code: f.code, name: f.name, account: account.code, custodian: custodian, imprestAmount: imprest, voucherLimit: limit });
    return dto;
  });
}

/** Changes a fund's name, custodian, imprest amount or voucher limit (bank.manage). The custodian changes only with no voucher open. */
export async function updateFund(db: Database, session: Session, companyId: string, id: string, input: { name?: string | undefined; custodianId?: string | undefined; imprestAmount?: string | undefined; voucherLimit?: string | undefined }) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const f = await getFund(tx, companyId, id, true);
    if (f.status !== 'ACTIVE') throw treasuryRefused([`Fund ${f.code} is closed`]);
    const imprest = normalizeDecimal(input.imprestAmount ?? f.imprestAmount, s);
    const limit = normalizeDecimal(input.voucherLimit ?? f.voucherLimit, s);
    const errors = amountErrors(imprest, limit, s);
    let custodianLabel = f.custodianLabel;
    if (input.custodianId && input.custodianId !== f.custodianId) {
      const name = await memberName(tx, input.custodianId, companyId);
      if (!name) errors.push('The custodian must be a member of this company (default D-168)');
      else custodianLabel = name;
      const [open] = await tx.select({ id: pettyCashVouchers.id }).from(pettyCashVouchers).where(and(eq(pettyCashVouchers.fundId, id), inArray(pettyCashVouchers.status, ['DRAFT', 'SUBMITTED']))).limit(1);
      if (open) errors.push('The custodian changes only when no voucher is open; post, return and cancel, or cancel the open vouchers first');
    }
    if (errors.length) throw treasuryRefused(errors);
    const before = { name: f.name, custodian: f.custodianLabel, imprestAmount: f.imprestAmount, voucherLimit: f.voucherLimit };
    const [after] = await tx
      .update(pettyCashFunds)
      .set({ name: input.name ?? f.name, custodianId: input.custodianId ?? f.custodianId, custodianLabel, imprestAmount: imprest, voucherLimit: limit, updatedBy: session.user.id, updatedByLabel: session.actorLabel, updatedAt: new Date() })
      .where(eq(pettyCashFunds.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'petty_cash_fund', id, 'UPDATE', before, { name: after!.name, custodian: after!.custodianLabel, imprestAmount: after!.imprestAmount, voucherLimit: after!.voucherLimit });
    return fundDto(tx, after!);
  });
}

/** Closes a fund (bank.manage; D-175): no open voucher or replenishment and a zero balance. Final. */
export async function closeFund(db: Database, session: Session, companyId: string, id: string, reason: string) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const f = await getFund(tx, companyId, id, true);
    if (f.status !== 'ACTIVE') throw treasuryRefused([`Fund ${f.code} is already closed`]);
    const fig = await fundFigures(tx, f, s);
    const blockers = fundCloseBlockers({ openVouchers: fig.openVouchers, openReplenishment: !!fig.open, glBalance: fig.balance }, s);
    if (blockers.length) throw treasuryRefused(blockers);
    const [after] = await tx
      .update(pettyCashFunds)
      .set({ status: 'CLOSED', closedAt: new Date(), reason, updatedBy: session.user.id, updatedByLabel: session.actorLabel, updatedAt: new Date() })
      .where(eq(pettyCashFunds.id, id))
      .returning();
    await treasuryAudit(tx, session, companyId, 'petty_cash_fund', id, 'CLOSE', { status: 'ACTIVE' }, { status: 'CLOSED', reason });
    return fundDto(tx, after!);
  });
}

// ---------- vouchers ----------

async function voucherDto(db: Database, v: Voucher) {
  const [fund] = await db.select({ code: pettyCashFunds.code, name: pettyCashFunds.name }).from(pettyCashFunds).where(eq(pettyCashFunds.id, v.fundId));
  const lines = await db.select().from(pettyCashVoucherLines).where(eq(pettyCashVoucherLines.voucherId, v.id)).orderBy(asc(pettyCashVoucherLines.lineNo));
  const gls = lines.length ? await db.select({ id: glAccounts.id, code: glAccounts.code, name: glAccounts.name }).from(glAccounts).where(inArray(glAccounts.id, lines.map(l => l.accountId))) : [];
  const taxes = lines.length ? await db.select({ id: taxCodes.id, code: taxCodes.code }).from(taxCodes).where(inArray(taxCodes.id, lines.map(l => l.taxCodeId))) : [];
  const [replenishment] = v.replenishmentTransferId ? await db.select({ number: bankTransfers.number, status: bankTransfers.status }).from(bankTransfers).where(eq(bankTransfers.id, v.replenishmentTransferId)) : [];
  return {
    id: v.id,
    number: v.number,
    fundId: v.fundId,
    fundCode: fund?.code ?? '',
    fundName: fund?.name ?? '',
    voucherDate: v.voucherDate,
    payee: v.payee,
    receiptReference: v.receiptReference,
    currency: v.currency.trim(),
    netAmount: v.netAmount,
    vatAmount: v.vatAmount,
    amount: v.amount,
    status: v.status,
    submittedAt: v.submittedAt?.toISOString() ?? null,
    replenishmentTransferId: v.replenishmentTransferId,
    replenishmentNumber: replenishment?.number ?? null,
    replenishmentStatus: replenishment?.status ?? null,
    createdBy: v.createdBy,
    createdByLabel: v.createdByLabel,
    postedByLabel: v.postedByLabel,
    postedAt: v.postedAt?.toISOString() ?? null,
    journalId: v.journalId,
    reversalJournalId: v.reversalJournalId,
    reason: v.reason,
    createdAt: v.createdAt.toISOString(),
    lines: lines.map(l => ({
      lineNo: l.lineNo,
      accountCode: gls.find(g => g.id === l.accountId)?.code ?? '',
      accountName: gls.find(g => g.id === l.accountId)?.name ?? '',
      description: l.description,
      netAmount: l.netAmount,
      taxCode: taxes.find(t => t.id === l.taxCodeId)?.code ?? '',
      vatRate: l.vatRate,
      vatAmount: l.vatAmount,
      costCenter: l.costCenter
    }))
  };
}

export async function getVoucher(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(pettyCashVouchers).where(and(eq(pettyCashVouchers.id, id), eq(pettyCashVouchers.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Petty cash voucher');
  return row;
}

export const getVoucherDto = async (db: Database, companyId: string, id: string) => voucherDto(db, await getVoucher(db, companyId, id));

export async function listVouchers(db: Database, companyId: string, filter: { fundId?: string | undefined; status?: Voucher['status'] | undefined }) {
  const rows = await db
    .select()
    .from(pettyCashVouchers)
    .where(and(eq(pettyCashVouchers.companyId, companyId), filter.fundId ? eq(pettyCashVouchers.fundId, filter.fundId) : undefined, filter.status ? eq(pettyCashVouchers.status, filter.status) : undefined))
    .orderBy(desc(pettyCashVouchers.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => voucherDto(db, r)));
}

/** The custodian acts in person and holds pettycash.custodian in the company (D-170; deviation 1 in ADR section 26). */
function requireCustodian(session: Session, f: Fund, what: string) {
  if (f.custodianId !== session.user.id) throw forbidden('not_custodian', `Only ${f.custodianLabel}, the custodian of ${f.code}, can ${what} (default D-170)`);
  if (!session.principal || !canTreasury(session.principal.roles, 'pettycash.custodian')) throw forbidden('permission_denied', `You are the custodian of ${f.code} but your roles no longer allow pettycash.custodian; ask for the fund's custodian to be changed`);
}

export interface VoucherInput {
  fundId: string;
  voucherDate: string;
  payee: string;
  receiptReference?: string | undefined;
  lines: { accountCode: string; description: string; net: string; taxCode: string; costCenter?: string | undefined }[];
}

/**
 * Enters a draft voucher (D-169 to D-171): by the fund's custodian, dated no later than today, within the voucher limit and the cash
 * not already spoken for. Every line has a non-control expense account, a tax code that is not a reverse charge and, optionally, an
 * active cost centre. Lines are fixed at entry; a correction is a cancellation and a new voucher (deviation 2 in ADR section 26).
 */
export async function createVoucher(db: Database, session: Session, companyId: string, input: VoucherInput) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const f = await getFund(tx, companyId, input.fundId, true);
    if (f.status !== 'ACTIVE') throw treasuryRefused([`Fund ${f.code} is closed`]);
    requireCustodian(session, f, 'enter its vouchers');
    const fig = await fundFigures(tx, f, s);
    const errors: string[] = [];
    const accounts = await tx.select().from(glAccounts).where(eq(glAccounts.companyId, companyId));
    const taxes = await tx.select().from(taxCodes).where(eq(taxCodes.companyId, companyId));
    const centres = input.lines.some(l => l.costCenter) ? await tx.select().from(financeDimensions).where(and(eq(financeDimensions.companyId, companyId), eq(financeDimensions.kind, 'COST_CENTER'))) : [];
    const resolved = input.lines.map((l, i) => {
      const where = `Line ${i + 1}`;
      const gl = accounts.find(a => a.code === l.accountCode);
      if (!gl) errors.push(`${where}: account ${l.accountCode} does not exist`);
      else {
        if (!gl.isActive) errors.push(`${where}: account ${gl.code} is inactive`);
        if (accounts.some(a => a.parentId === gl.id)) errors.push(`${where}: account ${gl.code} is a header account; choose a posting account`);
        if (gl.controlKind) errors.push(`${where}: account ${gl.code} is a ${gl.controlKind} control account and is posted only from its sub-ledger`);
      }
      const tax = taxes.find(t => t.code === l.taxCode);
      if (!tax) errors.push(`${where}: tax code ${l.taxCode} does not exist`);
      else if (!tax.isActive || tax.effectiveFrom > input.voucherDate || (tax.effectiveTo !== null && tax.effectiveTo < input.voucherDate)) errors.push(`${where}: tax code ${tax.code} is not in force on ${input.voucherDate}`);
      else if (tax.rate && Number(tax.rate) !== 0 && !tax.inputAccountId) errors.push(`${where}: tax code ${tax.code} has no input VAT account`);
      if (l.costCenter) {
        const c = centres.find(d => d.code === l.costCenter);
        if (!c || !c.isActive) errors.push(`${where}: cost centre ${l.costCenter} does not exist or is inactive`);
      }
      return { accountId: gl?.id ?? '', description: l.description, net: l.net, taxId: tax?.id ?? '', vatRate: tax?.rate ?? '0', taxTreatment: tax?.treatment ?? null, costCenter: l.costCenter || null };
    });
    const domainLines: VoucherLineInput[] = resolved.map(l => ({ description: l.description, net: l.net, vatRate: l.vatRate, taxTreatment: l.taxTreatment }));
    errors.push(...voucherErrors(domainLines, { voucherLimit: f.voucherLimit, cashAvailable: subtractDecimal(fig.balance, fig.submitted, s), voucherDate: input.voucherDate, today: today() }, s));
    if (errors.length) throw treasuryRefused([...new Set(errors)]);
    const amounts = entryAmounts(domainLines, s);
    const [v] = await tx
      .insert(pettyCashVouchers)
      .values({
        tenantId: session.tenantId,
        companyId,
        fundId: f.id,
        voucherDate: input.voucherDate,
        payee: input.payee,
        receiptReference: input.receiptReference ?? '',
        currency: base.code,
        netAmount: amounts.net,
        vatAmount: amounts.vat,
        amount: amounts.total,
        createdBy: session.user.id,
        createdByLabel: session.actorLabel
      })
      .returning();
    await tx.insert(pettyCashVoucherLines).values(
      resolved.map((l, i) => ({ tenantId: session.tenantId, companyId, voucherId: v!.id, lineNo: i + 1, accountId: l.accountId, description: l.description.trim(), netAmount: amounts.lines[i]!.net, taxCodeId: l.taxId, vatRate: l.vatRate, vatAmount: amounts.lines[i]!.vat, costCenter: l.costCenter }))
    );
    const dto = await voucherDto(tx, v!);
    await treasuryAudit(tx, session, companyId, 'petty_cash_voucher', v!.id, 'CREATE', null, { fund: f.code, payee: v!.payee, amount: v!.amount, lines: dto.lines.length });
    return dto;
  });
}

/** Sends a draft for posting (the custodian), once the cash not already spoken for still covers it (D-169). */
export async function submitVoucher(db: Database, session: Session, companyId: string, id: string) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const v = await getVoucher(tx, companyId, id, true);
    const f = await getFund(tx, companyId, v.fundId, true);
    if (v.status !== 'DRAFT') throw treasuryRefused([`The voucher is ${v.status.toLowerCase()}; only a draft can be submitted`]);
    if (f.status !== 'ACTIVE') throw treasuryRefused([`Fund ${f.code} is closed`]);
    requireCustodian(session, f, 'submit its vouchers');
    const fig = await fundFigures(tx, f, s);
    const available = subtractDecimal(fig.balance, fig.submitted, s);
    const errors: string[] = [];
    if (compareDecimal(v.amount, f.voucherLimit, s) > 0) errors.push(`The voucher comes to ${v.amount}, above the fund's limit of ${f.voucherLimit} per voucher (default D-169)`);
    if (compareDecimal(v.amount, available, s) > 0) errors.push(`The voucher comes to ${v.amount} but the fund holds only ${available} not already spoken for (default D-169)`);
    if (errors.length) throw treasuryRefused(errors);
    const [after] = await tx.update(pettyCashVouchers).set({ status: 'SUBMITTED', submittedAt: new Date(), reason: null }).where(eq(pettyCashVouchers.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'petty_cash_voucher', id, 'SUBMIT', { status: v.status }, { status: 'SUBMITTED', amount: v.amount });
    return voucherDto(tx, after!);
  });
}

/** Someone who may post petty cash sends a submitted voucher back to its custodian with a reason (deviation 2 in ADR section 26). */
export async function returnVoucher(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const v = await getVoucher(tx, companyId, id, true);
    const f = await getFund(tx, companyId, v.fundId);
    if (v.status !== 'SUBMITTED') throw treasuryRefused([`The voucher is ${v.status.toLowerCase()}; only a submitted voucher can be returned`]);
    if (session.user.id === f.custodianId || session.user.id === v.createdBy) throw sodRefused('You are the custodian; someone else who may post petty cash returns or posts the voucher (default D-170)');
    const [after] = await tx.update(pettyCashVouchers).set({ status: 'DRAFT', submittedAt: null, reason }).where(eq(pettyCashVouchers.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'petty_cash_voucher', id, 'RETURN', { status: v.status }, { status: 'DRAFT', reason });
    return voucherDto(tx, after!);
  });
}

/**
 * Posts a submitted voucher once (D-170, rule TR-PC-1) by a pettycash.post holder who is neither its creator nor the custodian: the
 * PCV number and the journal (Dr each line's account with its cost centre and the input VAT, Cr the fund's GL account) in the open
 * period of the voucher date.
 */
export async function postVoucher(db: Database, session: Session, companyId: string, id: string) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const v = await getVoucher(tx, companyId, id, true);
    if (await findPostingEvent(tx, companyId, VOUCHER_SOURCE, id, 'PETTY_CASH_VOUCHER_POSTED')) return voucherDto(tx, v);
    const f = await getFund(tx, companyId, v.fundId, true);
    if (v.status !== 'SUBMITTED') throw treasuryRefused([`The voucher is ${v.status.toLowerCase()}; only a submitted voucher can be posted`]);
    if (session.user.id === f.custodianId || session.user.id === v.createdBy) throw sodRefused('You are the custodian or entered this voucher; someone else who may post petty cash must post it (default D-170)');
    if (f.status !== 'ACTIVE') throw treasuryRefused([`Fund ${f.code} is closed`]);
    const account = await fundAccount(tx, f);
    const lines = await tx.select().from(pettyCashVoucherLines).where(eq(pettyCashVoucherLines.voucherId, id)).orderBy(asc(pettyCashVoucherLines.lineNo));
    const taxes = await tx.select().from(taxCodes).where(inArray(taxCodes.id, lines.map(l => l.taxCodeId)));
    const gls = await tx.select({ id: glAccounts.id, code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.companyId, companyId));
    const codeOf = (glId: string | null | undefined) => gls.find(g => g.id === glId)?.code ?? null;
    const period = await openPeriodFor(tx, companyId, v.voucherDate);
    const number = await allocateNumber(tx, companyId, 'PCV', yearOf(v.voucherDate));
    const journal = await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: 'PETTY_CASH', date: v.voucherDate, period, reference: number, narration: `Petty cash ${number} from ${f.code}, ${v.payee}${v.receiptReference ? ` (${v.receiptReference})` : ''}` },
      voucherPostingLines(
        {
          fundAccountCode: codeOf(account.glAccountId)!,
          reference: number,
          payee: v.payee,
          lines: lines.map(l => ({ accountCode: codeOf(l.accountId)!, description: l.description, net: l.netAmount, vat: l.vatAmount, vatAccountCode: codeOf(taxes.find(t => t.id === l.taxCodeId)?.inputAccountId), costCenter: l.costCenter }))
        },
        s
      ),
      'POST',
      { source: VOUCHER_SOURCE, number, rule: PETTY_CASH_VOUCHER_RULE }
    );
    const [after] = await tx
      .update(pettyCashVouchers)
      .set({ status: 'POSTED', number, journalId: journal.id, postedBy: session.user.id, postedByLabel: session.actorLabel, postedAt: new Date() })
      .where(eq(pettyCashVouchers.id, id))
      .returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: VOUCHER_SOURCE, sourceId: id, eventType: 'PETTY_CASH_VOUCHER_POSTED', ruleId: PETTY_CASH_VOUCHER_RULE, journalId: journal.id });
    await treasuryAudit(tx, session, companyId, 'petty_cash_voucher', id, 'POST', { status: v.status }, { status: 'POSTED', number, journal: journal.number, amount: v.amount, fund: f.code });
    return voucherDto(tx, after!);
  });
}

/** Reverses a posted voucher once; refused while a replenishment that is not cancelled or reversed covers it (D-172). */
export async function reverseVoucher(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const v = await getVoucher(tx, companyId, id, true);
    if (v.status !== 'POSTED' || !v.journalId) throw treasuryRefused([`The voucher is ${v.status.toLowerCase()}; only a posted voucher can be reversed`]);
    if (v.replenishmentTransferId) {
      const [t] = await tx.select().from(bankTransfers).where(eq(bankTransfers.id, v.replenishmentTransferId));
      if (t && LIVE_TRANSFER.includes(t.status)) throw treasuryRefused([`The voucher is covered by replenishment ${t.number ?? '(draft)'}; cancel or reverse the replenishment first (default D-172)`]);
    }
    const { period, date } = await reversalPeriod(tx, companyId);
    const reversal = await postReversal(tx, session, companyId, await getJournal(tx, companyId, v.journalId), period, date, reason);
    const [after] = await tx.update(pettyCashVouchers).set({ status: 'REVERSED', reversalJournalId: reversal.id, reason }).where(eq(pettyCashVouchers.id, id)).returning();
    await recordPostingEvent(tx, session, companyId, { sourceType: VOUCHER_SOURCE, sourceId: id, eventType: 'PETTY_CASH_VOUCHER_REVERSED', ruleId: PETTY_CASH_VOUCHER_RULE, journalId: reversal.id });
    await treasuryAudit(tx, session, companyId, 'petty_cash_voucher', id, 'REVERSE', { status: 'POSTED' }, { status: 'REVERSED', journal: reversal.number, reason });
    return voucherDto(tx, after!);
  });
}

/** Cancels a voucher not yet posted: the custodian, or someone who may post petty cash. */
export async function cancelVoucher(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const v = await getVoucher(tx, companyId, id, true);
    const f = await getFund(tx, companyId, v.fundId);
    if (v.status !== 'DRAFT' && v.status !== 'SUBMITTED') throw treasuryRefused([`The voucher is ${v.status.toLowerCase()}; only a voucher not yet posted can be cancelled (reverse a posted one)`]);
    const mayPost = !!session.principal && canTreasury(session.principal.roles, 'pettycash.post');
    if (session.user.id !== f.custodianId && !mayPost) throw forbidden('not_custodian', `Only ${f.custodianLabel}, the custodian, or someone who may post petty cash can cancel this voucher`);
    const [after] = await tx.update(pettyCashVouchers).set({ status: 'CANCELLED', reason }).where(eq(pettyCashVouchers.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'petty_cash_voucher', id, 'CANCEL', { status: v.status }, { status: 'CANCELLED', reason });
    return voucherDto(tx, after!);
  });
}

// ---------- replenishment (D-172) ----------

/**
 * Enters the replenishment of a fund (transfer.enter): a draft transfer from the chosen bank or cash account into the fund for
 * exactly the posted vouchers not yet replenished, which are linked to it. One open replenishment per fund. It is then submitted,
 * approved and released as any transfer (D-159); the database refuses to submit or release it unless its amount still equals the
 * posted vouchers it covers.
 */
export async function replenishFund(db: Database, session: Session, companyId: string, id: string, input: { fromAccountId: string; transferDate: string; reference?: string | undefined }) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const f = await getFund(tx, companyId, id, true);
    if (f.status !== 'ACTIVE') throw treasuryRefused([`Fund ${f.code} is closed`]);
    const fig = await fundFigures(tx, f, s);
    if (fig.open) throw treasuryRefused([`Fund ${f.code} already has an open replenishment${fig.open.number ? ` ${fig.open.number}` : ''}; release or cancel it first (default D-172)`]);
    if (!fig.unreplenished.length) throw treasuryRefused([`Fund ${f.code} has no posted voucher waiting for replenishment (default D-172)`]);
    const amount = sumDecimal(fig.unreplenished.map(v => v.amount), s);
    const numbers = fig.unreplenished.map(v => v.number).join(', ');
    const transfer = await insertTransfer(
      tx,
      session,
      companyId,
      { fromAccountId: input.fromAccountId, toAccountId: f.bankAccountId, transferDate: input.transferDate, amount, reference: input.reference || `Replenish ${f.code}`, notes: `Replenishes ${numbers}`.slice(0, 500) },
      f.id
    );
    await tx.update(pettyCashVouchers).set({ replenishmentTransferId: transfer.id }).where(inArray(pettyCashVouchers.id, fig.unreplenished.map(v => v.id)));
    await treasuryAudit(tx, session, companyId, 'petty_cash_fund', f.id, 'REPLENISH', null, { transfer: transfer.id, amount, vouchers: numbers });
    return { fund: await fundDto(tx, f), transfer: await transferDto(tx, (await tx.select().from(bankTransfers).where(eq(bankTransfers.id, transfer.id)))[0]!) };
  });
}

// ---------- counts (D-173) ----------

async function countDto(db: Database, c: Count) {
  const [fund] = await db.select({ code: pettyCashFunds.code, name: pettyCashFunds.name }).from(pettyCashFunds).where(eq(pettyCashFunds.id, c.fundId));
  return {
    id: c.id,
    number: c.number,
    fundId: c.fundId,
    fundCode: fund?.code ?? '',
    fundName: fund?.name ?? '',
    countDate: c.countDate,
    countedAmount: c.countedAmount,
    expectedAmount: c.expectedAmount,
    difference: c.difference,
    note: c.note,
    status: c.status,
    countedBy: c.countedBy,
    countedByLabel: c.countedByLabel,
    signedByLabel: c.signedByLabel,
    signedAt: c.signedAt?.toISOString() ?? null,
    journalId: c.journalId,
    reason: c.reason,
    createdAt: c.createdAt.toISOString()
  };
}

export async function getCount(db: Database, companyId: string, id: string, lock = false) {
  const query = db.select().from(pettyCashCounts).where(and(eq(pettyCashCounts.id, id), eq(pettyCashCounts.companyId, companyId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw notFound('Petty cash count');
  return row;
}

export async function listCounts(db: Database, companyId: string, filter: { fundId?: string | undefined }) {
  const rows = await db
    .select()
    .from(pettyCashCounts)
    .where(and(eq(pettyCashCounts.companyId, companyId), filter.fundId ? eq(pettyCashCounts.fundId, filter.fundId) : undefined))
    .orderBy(desc(pettyCashCounts.createdAt))
    .limit(200);
  return Promise.all(rows.map(r => countDto(db, r)));
}

/** Records a cash count (the custodian): expected = GL balance less vouchers submitted and not yet posted (D-173). */
export async function recordCount(db: Database, session: Session, companyId: string, input: { fundId: string; countDate: string; countedAmount: string; note?: string | undefined }) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const f = await getFund(tx, companyId, input.fundId, true);
    if (f.status !== 'ACTIVE') throw treasuryRefused([`Fund ${f.code} is closed`]);
    requireCustodian(session, f, 'count its cash');
    if (input.countDate > today()) throw treasuryRefused(['A count is not dated in the future']);
    if (compareDecimal(input.countedAmount, '0', s) < 0) throw treasuryRefused(['The counted amount cannot be negative']);
    const fig = await fundFigures(tx, f, s);
    const result = countResult(input.countedAmount, fig.balance, fig.submitted, s);
    const [c] = await tx
      .insert(pettyCashCounts)
      .values({
        tenantId: session.tenantId,
        companyId,
        fundId: f.id,
        countDate: input.countDate,
        countedAmount: normalizeDecimal(input.countedAmount, s),
        expectedAmount: result.expected,
        difference: result.difference,
        note: input.note ?? '',
        countedBy: session.user.id,
        countedByLabel: session.actorLabel
      })
      .returning();
    await treasuryAudit(tx, session, companyId, 'petty_cash_count', c!.id, 'CREATE', null, { fund: f.code, counted: c!.countedAmount, expected: c!.expectedAmount, difference: c!.difference });
    return countDto(tx, c!);
  });
}

/**
 * Signs off a count (pettycash.post, not the counter or the custodian). The expected amount is worked out again and the sign-off is
 * refused if it changed since the count (record a new count). A difference posts once (rule TR-PC-3, PCD number) to the petty cash
 * difference account of the treasury settings, and is refused until that account is set (D-173).
 */
export async function signCount(db: Database, session: Session, companyId: string, id: string) {
  const base = await baseCurrencyOf(db, companyId);
  const s = base.scale;
  return db.transaction(async tx => {
    const c = await getCount(tx, companyId, id, true);
    if (await findPostingEvent(tx, companyId, COUNT_SOURCE, id, 'PETTY_CASH_COUNT_POSTED')) return countDto(tx, c);
    const f = await getFund(tx, companyId, c.fundId, true);
    if (c.status !== 'RECORDED') throw treasuryRefused([`The count is ${c.status.toLowerCase()}; only a recorded count can be signed off`]);
    if (session.user.id === c.countedBy || session.user.id === f.custodianId) throw sodRefused('You counted the cash or are the custodian; someone else who may post petty cash signs off the count (default D-173)');
    const fig = await fundFigures(tx, f, s);
    const { expected } = countResult(c.countedAmount, fig.balance, fig.submitted, s);
    if (compareDecimal(expected, c.expectedAmount, s) !== 0) throw treasuryRefused([`The fund should now hold ${expected}, not ${c.expectedAmount} as when the cash was counted; cancel this count and count again`]);
    let number: string | null = null;
    let journalId: string | null = null;
    let journalNumber: string | null = null;
    if (compareDecimal(c.difference, '0', s) !== 0) {
      const [settings] = await tx.select().from(treasurySettings).where(eq(treasurySettings.companyId, companyId));
      if (!settings?.pettyCashDifferenceAccountId) throw treasuryRefused(['The petty cash difference account is not set in the treasury settings; a bank.manage holder must choose it before a count with a difference is signed off (default D-173)']);
      const gls = await tx.select({ id: glAccounts.id, code: glAccounts.code }).from(glAccounts).where(eq(glAccounts.companyId, companyId));
      const codeOf = (glId: string) => gls.find(g => g.id === glId)!.code;
      const period = await openPeriodFor(tx, companyId, c.countDate);
      number = await allocateNumber(tx, companyId, 'PCD', yearOf(c.countDate));
      const journal = await postSystemJournal(
        tx,
        session,
        companyId,
        { voucherType: 'PETTY_CASH', date: c.countDate, period, reference: number, narration: `Petty cash count ${number} of ${f.code}: counted ${c.countedAmount}, expected ${c.expectedAmount}` },
        countDifferencePostingLines({ fundAccountCode: codeOf(fig.account.glAccountId), differenceAccountCode: codeOf(settings.pettyCashDifferenceAccountId), difference: c.difference, reference: number }, s),
        'POST',
        { source: COUNT_SOURCE, number, rule: PETTY_CASH_COUNT_RULE }
      );
      journalId = journal.id;
      journalNumber = journal.number;
    }
    const [after] = await tx
      .update(pettyCashCounts)
      .set({ status: 'SIGNED', number, journalId, signedBy: session.user.id, signedByLabel: session.actorLabel, signedAt: new Date() })
      .where(eq(pettyCashCounts.id, id))
      .returning();
    if (journalId) await recordPostingEvent(tx, session, companyId, { sourceType: COUNT_SOURCE, sourceId: id, eventType: 'PETTY_CASH_COUNT_POSTED', ruleId: PETTY_CASH_COUNT_RULE, journalId });
    await treasuryAudit(tx, session, companyId, 'petty_cash_count', id, 'SIGN', { status: c.status }, { status: 'SIGNED', number, journal: journalNumber, difference: c.difference });
    return countDto(tx, after!);
  });
}

/** Cancels a recorded count: the counter, or someone who may post petty cash (deviation 3 in ADR section 26). */
export async function cancelCount(db: Database, session: Session, companyId: string, id: string, reason: string) {
  return db.transaction(async tx => {
    const c = await getCount(tx, companyId, id, true);
    if (c.status !== 'RECORDED') throw treasuryRefused([`The count is ${c.status.toLowerCase()}; only a recorded count can be cancelled`]);
    const mayPost = !!session.principal && canTreasury(session.principal.roles, 'pettycash.post');
    if (session.user.id !== c.countedBy && !mayPost) throw forbidden('not_counter', `Only ${c.countedByLabel}, who counted the cash, or someone who may post petty cash can cancel this count`);
    const [after] = await tx.update(pettyCashCounts).set({ status: 'CANCELLED', reason }).where(eq(pettyCashCounts.id, id)).returning();
    await treasuryAudit(tx, session, companyId, 'petty_cash_count', id, 'CANCEL', { status: c.status }, { status: 'CANCELLED', reason });
    return countDto(tx, after!);
  });
}
