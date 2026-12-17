import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import {
  checkPostingPeriod,
  compareDecimal,
  formatDecimal,
  rateOn,
  computeStatementTotals,
  currentPostingPeriod,
  fromScaled,
  normalizeDecimal,
  postingDateFor,
  prepareJournalLines,
  reversalLines,
  toScaled,
  type JournalLineInput,
  type LedgerAccount,
  type PostingPeriod,
  type PreparedLine
} from '@artify/domain';
import { writeAudit } from '../db/audit.ts';
import type { Database } from '../db/connect.ts';
import { allocateNumber } from '../db/numbering.ts';
import { approvalRequests, bankMatchItems, companies, currencies, exchangeRates, financeDimensions, fiscalPeriods, glAccounts, journalEntries, journalLines, postingEvents } from '../db/schema.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import type { Session } from '../session.ts';

// Plan T-16a: the general ledger on the server. Every rule is decided here from database state; the database triggers of
// migration 0008 enforce the same invariants again underneath (balanced, immutable once posted, open period, one reversal).

const SCALE = 3; // numeric(18,3): every amount column
export const JOURNAL_NUMBER_SERIES = 'JV';

type Entry = typeof journalEntries.$inferSelect;
type Period = typeof fiscalPeriods.$inferSelect;
type Account = typeof glAccounts.$inferSelect;

export const periodCode = (p: Pick<Period, 'fiscalYear' | 'periodNo'>) => `${p.fiscalYear}-${String(p.periodNo).padStart(2, '0')}`;
const toPostingPeriod = (p: Period): PostingPeriod & { row: Period } => ({
  id: p.id,
  code: periodCode(p),
  startsOn: p.startsOn,
  endsOn: p.endsOn,
  status: p.status,
  row: p
});
const today = () => new Date().toISOString().slice(0, 10);

/** A refusal the user can act on: 422 with one message per reason (the same reasons the web app gives). */
export const refused = (errors: string[]) =>
  new AppError(422, 'journal_refused', 'The journal was refused', errors.join('; '), { errors: errors.map(message => ({ in: 'body', path: '', message })) });

const pgCode = (error: unknown) => (error as { cause?: { code?: string }; code?: string })?.cause?.code ?? (error as { code?: string })?.code;

export async function loadPeriods(db: Database, companyId: string) {
  const rows = await db.select().from(fiscalPeriods).where(eq(fiscalPeriods.companyId, companyId)).orderBy(asc(fiscalPeriods.startsOn));
  return rows.map(toPostingPeriod);
}

export async function loadAccounts(db: Database, companyId: string): Promise<Account[]> {
  return db.select().from(glAccounts).where(eq(glAccounts.companyId, companyId)).orderBy(asc(glAccounts.code));
}

/** What the journal rules need: base currency, currency decimals, the chart with each account's sub-accounts, and the
 * exchange rates in force on `onDate` (default D-33: the latest manual rate on or before the date). */
export async function ledgerContext(db: Database, companyId: string, onDate: string = today()) {
  const [company] = await db.select({ baseCurrency: companies.baseCurrency }).from(companies).where(eq(companies.id, companyId));
  if (!company) throw notFound('Company');
  const scales = new Map((await db.select().from(currencies)).map(c => [c.code.trim(), c.minorUnits]));
  const accounts = await loadAccounts(db, companyId);
  const codeById = new Map(accounts.map(a => [a.id, a.code]));
  const ledgerAccounts: LedgerAccount[] = accounts.map(a => ({
    id: a.id,
    code: a.code,
    name: a.name,
    isActive: a.isActive,
    childCodes: accounts.filter(c => c.parentId === a.id).map(c => c.code),
    currency: a.currency?.trim() ?? null,
    controlKind: a.controlKind ?? null
  }));
  const rates = await db
    .select({ currency: exchangeRates.currency, rateDate: exchangeRates.rateDate, rate: exchangeRates.rate })
    .from(exchangeRates)
    .where(and(eq(exchangeRates.companyId, companyId), lte(exchangeRates.rateDate, onDate)));
  return {
    baseCurrency: company.baseCurrency.trim(),
    currencyScale: (code: string) => scales.get(code),
    rateFor: (code: string) => rateOn(rates.filter(r => r.currency.trim() === code), onDate)?.rate,
    accounts: ledgerAccounts,
    codeById
  };
}

type LineDimensions = { costCenterId: string | null; profitCenterId: string | null; counterpartyCompanyId: string | null };

/** Resolves the dimension and counterparty codes of prepared lines to ids of the company (default D-37 and D-38). */
async function resolveDimensions(db: Database, companyId: string, lines: readonly PreparedLine[]): Promise<{ dims: Map<number, LineDimensions>; errors: string[] }> {
  const dims = new Map<number, LineDimensions>();
  const errors: string[] = [];
  if (!lines.some(l => l.costCenter || l.profitCenter || l.counterparty)) return { dims, errors };
  const values = await db.select().from(financeDimensions).where(eq(financeDimensions.companyId, companyId));
  const others = await db.select({ id: companies.id, code: companies.code }).from(companies);
  for (const l of lines) {
    const where = `Line ${l.lineNo}`;
    const find = (kind: 'COST_CENTER' | 'PROFIT_CENTER', code: string | undefined, label: string) => {
      if (!code) return null;
      const d = values.find(v => v.kind === kind && v.code === code);
      if (!d || !d.isActive) {
        errors.push(`${where}: ${label} ${code} does not exist or is inactive`);
        return null;
      }
      return d.id;
    };
    let counterpartyCompanyId: string | null = null;
    if (l.counterparty) {
      const c = others.find(o => o.code === l.counterparty);
      if (!c) errors.push(`${where}: intercompany counterparty ${l.counterparty} is not a company you can see`);
      else if (c.id === companyId) errors.push(`${where}: a company cannot be its own intercompany counterparty`);
      else counterpartyCompanyId = c.id;
    }
    dims.set(l.lineNo, { costCenterId: find('COST_CENTER', l.costCenter, 'cost centre'), profitCenterId: find('PROFIT_CENTER', l.profitCenter, 'profit centre'), counterpartyCompanyId });
  }
  return { dims, errors };
}

// ---------- reading journals ----------

export interface JournalLineDto {
  lineNo: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  currency: string;
  rate: string;
  debit: string;
  credit: string;
  baseDebit: string;
  baseCredit: string;
  description: string;
  costCenter: string | null;
  profitCenter: string | null;
  counterparty: string | null;
}

export interface JournalDto {
  id: string;
  number: string;
  voucherType: Entry['voucherType'];
  status: Entry['status'];
  voucherDate: string;
  postingDate: string;
  periodId: string | null;
  periodCode: string | null;
  currency: string;
  totalDebit: string;
  totalCredit: string;
  reference: string;
  narration: string;
  reversalOf: string | null;
  reversedBy: string | null;
  createdBy: string | null;
  createdByLabel: string;
  postedBy: string | null;
  postedByLabel: string | null;
  postedAt: string | null;
  createdAt: string;
  lines: JournalLineDto[];
}

/** Journals with their lines, period codes and the reversal that cancels each (if any). */
export async function journalsWithLines(db: Database, entries: Entry[]): Promise<JournalDto[]> {
  if (entries.length === 0) return [];
  const ids = entries.map(e => e.id);
  const lines = await db
    .select({
      line: journalLines,
      code: glAccounts.code,
      name: glAccounts.name
    })
    .from(journalLines)
    .innerJoin(glAccounts, eq(glAccounts.id, journalLines.accountId))
    .where(inArray(journalLines.entryId, ids))
    .orderBy(asc(journalLines.entryId), asc(journalLines.lineNo));
  const reversals = await db
    .select({ id: journalEntries.id, of: journalEntries.reversalOf })
    .from(journalEntries)
    .where(inArray(journalEntries.reversalOf, ids));
  const periodIds = [...new Set(entries.map(e => e.periodId).filter((p): p is string => !!p))];
  const periods = periodIds.length ? await db.select().from(fiscalPeriods).where(inArray(fiscalPeriods.id, periodIds)) : [];
  const dimIds = [...new Set(lines.flatMap(l => [l.line.costCenterId, l.line.profitCenterId]).filter((d): d is string => !!d))];
  const dimCode = new Map((dimIds.length ? await db.select({ id: financeDimensions.id, code: financeDimensions.code }).from(financeDimensions).where(inArray(financeDimensions.id, dimIds)) : []).map(d => [d.id, d.code]));
  const companyIds = [...new Set(lines.map(l => l.line.counterpartyCompanyId).filter((d): d is string => !!d))];
  const companyCode = new Map((companyIds.length ? await db.select({ id: companies.id, code: companies.code }).from(companies).where(inArray(companies.id, companyIds)) : []).map(c => [c.id, c.code]));
  return entries.map(e => {
    const period = periods.find(p => p.id === e.periodId);
    return {
      id: e.id,
      number: e.number,
      voucherType: e.voucherType,
      status: e.status,
      voucherDate: e.voucherDate,
      postingDate: e.postingDate,
      periodId: e.periodId,
      periodCode: period ? periodCode(period) : null,
      currency: e.currency.trim(),
      totalDebit: normalizeDecimal(e.totalDebit, SCALE),
      totalCredit: normalizeDecimal(e.totalCredit, SCALE),
      reference: e.reference,
      narration: e.narration,
      reversalOf: e.reversalOf,
      reversedBy: reversals.find(r => r.of === e.id)?.id ?? null,
      createdBy: e.createdBy,
      createdByLabel: e.createdByLabel,
      postedBy: e.postedBy,
      postedByLabel: e.postedByLabel,
      postedAt: e.postedAt?.toISOString() ?? null,
      createdAt: e.createdAt.toISOString(),
      lines: lines
        .filter(l => l.line.entryId === e.id)
        .map(l => ({
          lineNo: l.line.lineNo,
          accountId: l.line.accountId,
          accountCode: l.code,
          accountName: l.name,
          currency: l.line.currency.trim(),
          rate: l.line.rate,
          debit: normalizeDecimal(l.line.debit, SCALE),
          credit: normalizeDecimal(l.line.credit, SCALE),
          baseDebit: normalizeDecimal(l.line.baseDebit, SCALE),
          baseCredit: normalizeDecimal(l.line.baseCredit, SCALE),
          description: l.line.description,
          costCenter: l.line.costCenterId ? (dimCode.get(l.line.costCenterId) ?? null) : null,
          profitCenter: l.line.profitCenterId ? (dimCode.get(l.line.profitCenterId) ?? null) : null,
          counterparty: l.line.counterpartyCompanyId ? (companyCode.get(l.line.counterpartyCompanyId) ?? null) : null
        }))
    };
  });
}

export async function getJournal(db: Database, companyId: string, id: string): Promise<JournalDto> {
  const [entry] = await db
    .select()
    .from(journalEntries)
    .where(and(eq(journalEntries.id, id), eq(journalEntries.companyId, companyId)));
  if (!entry) throw notFound('Journal');
  return (await journalsWithLines(db, [entry]))[0]!;
}

// ---------- writing journals ----------

const audit = (tx: Database, session: Session, companyId: string, entityId: string, action: string, before: unknown, after: unknown) =>
  writeAudit(tx, {
    tenantId: session.tenantId,
    companyId,
    actorUserId: session.user.id,
    actorLabel: session.actorLabel,
    entity: 'journal_entry',
    entityId,
    action,
    before,
    after,
    requestId: session.requestId
  });

const summary = (j: JournalDto) => ({
  number: j.number,
  status: j.status,
  voucherType: j.voucherType,
  postingDate: j.postingDate,
  periodCode: j.periodCode,
  totalDebit: j.totalDebit,
  totalCredit: j.totalCredit,
  reversalOf: j.reversalOf,
  lines: j.lines.map(l => ({
    account: l.accountCode,
    debit: l.baseDebit,
    credit: l.baseCredit
  }))
});

/**
 * Runs the database's deferred posting checks now, so a violation is reported to the caller instead of failing the commit, then
 * defers them again: every deferrable constraint is declared INITIALLY DEFERRED, so the rest of the transaction (for example a
 * cheque issued after its payment's journal, T-19c) is checked at commit as declared.
 */
async function checkNow(tx: Database) {
  try {
    await tx.execute(sql`set constraints all immediate`);
    await tx.execute(sql`set constraints all deferred`);
  } catch (error) {
    const code = pgCode(error);
    if (code === '23514' || code === '23001') {
      const message = (error as { cause?: { message?: string } }).cause?.message ?? (error as Error).message;
      throw new AppError(422, 'ledger_integrity', 'The ledger refused the journal', message);
    }
    throw error;
  }
}

async function insertJournal(
  tx: Database,
  session: Session,
  companyId: string,
  header: {
    voucherType: Entry['voucherType'];
    voucherDate: string;
    postingDate: string;
    currency: string;
    reference: string;
    narration: string;
    reversalOf?: string;
  },
  lines: PreparedLine[],
  totals: { debit: string; credit: string },
  dims: Map<number, LineDimensions> = new Map()
): Promise<string> {
  const number = await allocateNumber(tx, companyId, JOURNAL_NUMBER_SERIES, Number(header.postingDate.slice(0, 4)));
  const [entry] = await tx
    .insert(journalEntries)
    .values({
      tenantId: session.tenantId,
      companyId,
      number,
      voucherType: header.voucherType,
      voucherDate: header.voucherDate,
      postingDate: header.postingDate,
      currency: header.currency,
      totalDebit: totals.debit,
      totalCredit: totals.credit,
      reference: header.reference,
      narration: header.narration,
      reversalOf: header.reversalOf ?? null,
      createdBy: session.user.id,
      createdByLabel: session.actorLabel
    })
    .returning({ id: journalEntries.id });
  if (lines.length) {
    await tx.insert(journalLines).values(
      lines.map(l => ({
        entryId: entry!.id,
        companyId,
        lineNo: l.lineNo,
        accountId: l.accountId,
        currency: l.currency,
        rate: l.rate,
        debit: l.debit,
        credit: l.credit,
        baseDebit: l.baseDebit,
        baseCredit: l.baseCredit,
        description: l.description,
        costCenterId: dims.get(l.lineNo)?.costCenterId ?? null,
        profitCenterId: dims.get(l.lineNo)?.profitCenterId ?? null,
        counterpartyCompanyId: dims.get(l.lineNo)?.counterpartyCompanyId ?? null
      }))
    );
  }
  return entry!.id;
}

/** Moves a journal to POSTED in one guarded statement, so two simultaneous posts cannot both win. */
async function markPosted(tx: Database, session: Session, id: string, number: string, periodId: string) {
  // Holds the period while posting, so a simultaneous close (which takes the period FOR UPDATE) waits or is waited for.
  const [period] = await tx.select({ status: fiscalPeriods.status }).from(fiscalPeriods).where(eq(fiscalPeriods.id, periodId)).for('share');
  if (period?.status !== 'OPEN') throw refused([`${number} cannot be posted: its period is no longer open`]);
  const [row] = await tx
    .update(journalEntries)
    .set({
      status: 'POSTED',
      periodId,
      postedBy: session.user.id,
      postedByLabel: session.actorLabel,
      postedAt: new Date()
    })
    .where(and(eq(journalEntries.id, id), inArray(journalEntries.status, ['DRAFT', 'SUBMITTED', 'APPROVED'])))
    .returning({ id: journalEntries.id });
  if (!row) throw conflict('journal_not_postable', `${number} has already been posted or is no longer open`);
  await checkNow(tx);
}

export interface CreateJournalInput {
  voucherType: Entry['voucherType'];
  voucherDate: string;
  postingDate: string;
  reference: string;
  narration: string;
  lines: JournalLineInput[];
  post: boolean;
}

const asInput = (lines: readonly JournalLineDto[]): JournalLineInput[] =>
  lines.map(l => ({
    accountCode: l.accountCode,
    debit: l.debit,
    credit: l.credit,
    currency: l.currency,
    description: l.description,
    // The stored rate: the base amounts on the lines were computed with it and do not change when the journal is posted.
    rate: l.rate,
    ...(l.costCenter ? { costCenter: l.costCenter } : {}),
    ...(l.profitCenter ? { profitCenter: l.profitCenter } : {}),
    ...(l.counterparty ? { counterparty: l.counterparty } : {})
  }));

/**
 * Default D-36 (owner decision Q-4): whoever posts a journal may do so alone up to their approval limit in the company. Above it,
 * or with no limit, the journal needs an APPROVED approval request (another person, within their own limit; see T-14) for
 * exactly its amount. Reasons it may not be posted now; empty when it may.
 */
async function approvalGate(db: Database, session: Session, companyId: string, journal: { id?: string; number: string; total: string; currency: string }): Promise<string[]> {
  const limit = session.principal?.approvalLimit ?? null;
  if (limit !== null && compareDecimal(normalizeDecimal(journal.total, SCALE), normalizeDecimal(limit, SCALE), SCALE) <= 0) return [];
  if (journal.id) {
    const [approved] = await db
      .select({ amount: approvalRequests.amount, decidedBy: approvalRequests.decidedBy, createdBy: journalEntries.createdBy })
      .from(approvalRequests)
      .innerJoin(journalEntries, eq(journalEntries.id, journal.id))
      .where(and(eq(approvalRequests.companyId, companyId), eq(approvalRequests.documentType, 'journal_entry'), eq(approvalRequests.documentId, journal.id), eq(approvalRequests.status, 'APPROVED')))
      .orderBy(desc(approvalRequests.decidedAt))
      .limit(1);
    // The approval counts only when it came from someone other than the journal's creator (maker-checker).
    if (approved && approved.decidedBy !== approved.createdBy && compareDecimal(normalizeDecimal(approved.amount, SCALE), normalizeDecimal(journal.total, SCALE), SCALE) === 0) return [];
  }
  const yours = limit === null ? 'you have no posting limit in this company' : `your posting limit is ${journal.currency} ${formatDecimal(limit, SCALE)}`;
  return [`${journal.number} totals ${journal.currency} ${formatDecimal(journal.total, SCALE)} and ${yours}; save it as a draft, submit it for approval and post it once it is approved`];
}

/** Creates a draft journal, or creates and posts it in one transaction (nothing is stored when posting is refused). */
export async function createJournal(db: Database, session: Session, companyId: string, input: CreateJournalInput): Promise<JournalDto> {
  const ctx = await ledgerContext(db, companyId, input.postingDate);
  const prepared = prepareJournalLines(input.lines, ctx, { post: input.post, voucherType: input.voucherType });
  const errors = prepared.ok ? [] : [...prepared.errors];
  const resolved = prepared.ok ? await resolveDimensions(db, companyId, prepared.lines) : { dims: new Map<number, LineDimensions>(), errors: [] };
  errors.push(...resolved.errors);
  let period: (PostingPeriod & { row: Period }) | undefined;
  if (input.post) {
    period = (await loadPeriods(db, companyId)).find(p => input.postingDate >= p.startsOn && input.postingDate <= p.endsOn);
    errors.push(...checkPostingPeriod(input.postingDate, period));
    if (prepared.ok && errors.length === 0) errors.push(...(await approvalGate(db, session, companyId, { number: 'This journal', total: prepared.totalDebit, currency: ctx.baseCurrency })));
  }
  if (errors.length > 0 || !prepared.ok) throw refused(errors);

  return db.transaction(async tx => {
    const id = await insertJournal(tx, session, companyId, { ...input, currency: ctx.baseCurrency }, prepared.lines, { debit: prepared.totalDebit, credit: prepared.totalCredit }, resolved.dims);
    const draft = await getJournal(tx, companyId, id);
    await audit(tx, session, companyId, id, 'CREATE', null, summary(draft));
    if (!input.post) return draft;
    await markPosted(tx, session, id, draft.number, period!.id);
    const posted = await getJournal(tx, companyId, id);
    await audit(tx, session, companyId, id, 'POST', { status: draft.status }, summary(posted));
    return posted;
  });
}

/** Checks a stored journal again against today's chart, rates and periods, as posting would. */
async function recheck(db: Database, companyId: string, journal: JournalDto) {
  const ctx = await ledgerContext(db, companyId, journal.postingDate);
  const prepared = prepareJournalLines(asInput(journal.lines), ctx, { post: true, voucherType: journal.voucherType });
  const period = (await loadPeriods(db, companyId)).find(p => journal.postingDate >= p.startsOn && journal.postingDate <= p.endsOn);
  return { ctx, prepared, period, errors: [...(prepared.ok ? [] : prepared.errors), ...checkPostingPeriod(journal.postingDate, period)] };
}

/** Posts a draft (or submitted or approved) journal after checking it again against today's chart and periods. */
export async function postJournal(db: Database, session: Session, companyId: string, id: string): Promise<JournalDto> {
  const before = await getJournal(db, companyId, id);
  if (before.status === 'POSTED') throw conflict('journal_already_posted', `${before.number} is already posted`);
  if (!['DRAFT', 'SUBMITTED', 'APPROVED'].includes(before.status)) throw refused([`${before.number} is ${before.status.toLowerCase()} and cannot be posted`]);
  const { period, errors } = await recheck(db, companyId, before);
  if (errors.length === 0) errors.push(...(await approvalGate(db, session, companyId, { id, number: before.number, total: before.totalDebit, currency: before.currency })));
  if (errors.length > 0) throw refused(errors);

  return db.transaction(async tx => {
    await markPosted(tx, session, id, before.number, period!.id);
    const posted = await getJournal(tx, companyId, id);
    await audit(tx, session, companyId, id, 'POST', { status: before.status }, summary(posted));
    return posted;
  });
}

/**
 * Submits a draft for approval (default D-36): the journal must be postable as it stands; it becomes SUBMITTED and an approval
 * request for its total is opened in the same transaction. Someone else approves it with POST /v1/approvals/:id/approve.
 */
export async function submitJournal(db: Database, session: Session, companyId: string, id: string): Promise<JournalDto & { approvalRequestId: string }> {
  const before = await getJournal(db, companyId, id);
  if (before.status !== 'DRAFT') throw refused([`${before.number} is ${before.status.toLowerCase()}; only a draft can be submitted for approval`]);
  const { errors } = await recheck(db, companyId, before);
  if (errors.length > 0) throw refused(errors);
  try {
    return await db.transaction(async tx => {
      const [row] = await tx
        .update(journalEntries)
        .set({ status: 'SUBMITTED' })
        .where(and(eq(journalEntries.id, id), eq(journalEntries.status, 'DRAFT')))
        .returning({ id: journalEntries.id });
      if (!row) throw conflict('journal_not_draft', `${before.number} is no longer a draft`);
      const [request] = await tx
        .insert(approvalRequests)
        .values({
          tenantId: session.tenantId,
          companyId,
          documentType: 'journal_entry',
          documentId: id,
          description: `${before.number}: ${before.narration}`.slice(0, 500),
          amount: before.totalDebit,
          currency: before.currency,
          requestedBy: session.user.id
        })
        .returning({ id: approvalRequests.id });
      const submitted = await getJournal(tx, companyId, id);
      await audit(tx, session, companyId, id, 'SUBMIT', { status: before.status }, { ...summary(submitted), approvalRequestId: request!.id });
      return { ...submitted, approvalRequestId: request!.id };
    });
  } catch (error) {
    if (pgCode(error) === '23505') throw conflict('approval_already_pending', `${before.number} already has an open approval request`);
    throw error;
  }
}

/**
 * Inserts and posts a journal the system builds (year-end closing, FX revaluation) or a reversal, inside the caller's
 * transaction. The lines are checked by the same rules; the period must be open.
 */
export async function postSystemJournal(
  tx: Database,
  session: Session,
  companyId: string,
  header: { voucherType: Entry['voucherType']; date: string; period: PostingPeriod; reference: string; narration: string; reversalOf?: string },
  lines: JournalLineInput[],
  action: string,
  before: unknown
): Promise<JournalDto> {
  const ctx = await ledgerContext(tx, companyId, header.date);
  const prepared = prepareJournalLines(lines, ctx, { post: true, voucherType: header.voucherType, reversal: !!header.reversalOf, system: true });
  const errors = [...(prepared.ok ? [] : prepared.errors), ...checkPostingPeriod(header.date, header.period)];
  const resolved = prepared.ok ? await resolveDimensions(tx, companyId, prepared.lines) : { dims: new Map<number, LineDimensions>(), errors: [] };
  errors.push(...resolved.errors);
  if (errors.length > 0 || !prepared.ok) throw refused(errors);
  const newId = await insertJournal(
    tx,
    session,
    companyId,
    { voucherType: header.voucherType, voucherDate: header.date, postingDate: header.date, currency: ctx.baseCurrency, reference: header.reference, narration: header.narration, reversalOf: header.reversalOf },
    prepared.lines,
    { debit: prepared.totalDebit, credit: prepared.totalCredit },
    resolved.dims
  );
  const number = (await tx.select({ n: journalEntries.number }).from(journalEntries).where(eq(journalEntries.id, newId)))[0]!.n;
  await markPosted(tx, session, newId, number, header.period.id);
  const posted = await getJournal(tx, companyId, newId);
  await audit(tx, session, companyId, newId, action, before, summary(posted));
  return posted;
}

/** The equal and opposite journal of `original`, at the original rates, posted on `date` in `period`. */
export async function postReversal(tx: Database, session: Session, companyId: string, original: JournalDto, period: PostingPeriod, date: string, reason: string | undefined, opts: { bouncedCheque?: boolean } = {}): Promise<JournalDto> {
  // A bank line matched to a statement is unmatched before its journal is reversed (plan T-19b, default D-144; migration 0039),
  // except the receipt of a cheque that bounced (T-19f, D-182): the deposit stays matched and the reversal meets the bank's return.
  const [matched] = await tx
    .select({ id: bankMatchItems.id })
    .from(bankMatchItems)
    .innerJoin(journalLines, eq(journalLines.id, bankMatchItems.journalLineId))
    .where(and(eq(bankMatchItems.isActive, true), eq(journalLines.entryId, original.id)))
    .limit(1);
  if (matched && !opts.bouncedCheque) throw refused([`${original.number} has a bank line matched to a bank statement; undo the match before reversing it (default D-144)`]);
  const lines = reversalLines(
    original.lines.map(l => ({
      ...l,
      ...(l.costCenter ? { costCenter: l.costCenter } : { costCenter: undefined }),
      ...(l.profitCenter ? { profitCenter: l.profitCenter } : { profitCenter: undefined }),
      ...(l.counterparty ? { counterparty: l.counterparty } : { counterparty: undefined })
    }))
  );
  try {
    return await postSystemJournal(
      tx,
      session,
      companyId,
      { voucherType: original.voucherType, date, period, reference: `REV-${original.number}`, narration: `Reversal of ${original.number}${reason ? `: ${reason}` : ''}`, reversalOf: original.id },
      lines,
      'REVERSE',
      { reverses: original.number }
    );
  } catch (error) {
    if (pgCode(error) === '23505') throw conflict('journal_already_reversed', `${original.number} has already been reversed`);
    throw error;
  }
}

/** Posts an equal and opposite journal in the earliest open period and links it to the original, which is never changed. */
export async function reverseJournal(db: Database, session: Session, companyId: string, id: string, reason: string | undefined): Promise<JournalDto> {
  const original = await getJournal(db, companyId, id);
  if (original.status !== 'POSTED') throw refused([`${original.number} is not posted; only posted vouchers can be reversed`]);
  if (original.reversedBy) throw conflict('journal_already_reversed', `${original.number} has already been reversed`);
  if (original.reversalOf) throw refused([`${original.number} is itself a reversal and cannot be reversed again`]);
  // A journal a document posted (plan T-17a, T-26) is reversed through its document, so the sub-ledger stays in step.
  const [event] = await db.select({ sourceType: postingEvents.sourceType }).from(postingEvents).where(and(eq(postingEvents.companyId, companyId), eq(postingEvents.journalId, id)));
  if (event) throw refused([`${original.number} was posted from a ${event.sourceType.replace(/_/g, ' ')}; reverse that document instead`]);
  const period = currentPostingPeriod(await loadPeriods(db, companyId));
  if (!period) throw refused(['There is no open fiscal period to post the reversal to']);
  const date = postingDateFor(period, today());
  try {
    return await db.transaction(tx => postReversal(tx, session, companyId, original, period, date, reason));
  } catch (error) {
    if (pgCode(error) === '23505') throw conflict('journal_already_reversed', `${original.number} has already been reversed`);
    throw error;
  }
}

// ---------- balances ----------

const debitNatured = (c: Account['accountClass']) => c === 'ASSET' || c === 'EXPENSE';

/** Sum of posted base debits and credits per account, between two posting dates (either end open). */
async function postedTotals(db: Database, companyId: string, range: { from?: string; before?: string; to?: string }) {
  const filters = [
    eq(journalEntries.companyId, companyId),
    eq(journalEntries.status, 'POSTED'),
    range.from ? gte(journalEntries.postingDate, range.from) : undefined,
    range.before ? lt(journalEntries.postingDate, range.before) : undefined,
    range.to ? lte(journalEntries.postingDate, range.to) : undefined
  ];
  const rows = await db
    .select({
      accountId: journalLines.accountId,
      debit: sql<string>`coalesce(sum(${journalLines.baseDebit}), 0)::text`,
      credit: sql<string>`coalesce(sum(${journalLines.baseCredit}), 0)::text`
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(...filters))
    .groupBy(journalLines.accountId);
  return new Map(
    rows.map(r => [
      r.accountId,
      {
        debit: toScaled(normalizeDecimal(r.debit, SCALE), SCALE),
        credit: toScaled(normalizeDecimal(r.credit, SCALE), SCALE)
      }
    ])
  );
}

interface Sums {
  openDebit: bigint;
  openCredit: bigint;
  debit: bigint;
  credit: bigint;
}

/** Adds every account's own sums to itself and all its ancestors, so headers and control accounts equal the sum of their children. */
function rollUp(accounts: Account[], own: Map<string, Sums>): Map<string, Sums> {
  const total = new Map(accounts.map(a => [a.id, { openDebit: 0n, openCredit: 0n, debit: 0n, credit: 0n }]));
  const byId = new Map(accounts.map(a => [a.id, a]));
  for (const a of accounts) {
    const s = own.get(a.id);
    if (!s) continue;
    const seen = new Set<string>();
    for (let node: Account | undefined = a; node && !seen.has(node.id); node = node.parentId ? byId.get(node.parentId) : undefined) {
      seen.add(node.id);
      const t = total.get(node.id)!;
      t.openDebit += s.openDebit;
      t.openCredit += s.openCredit;
      t.debit += s.debit;
      t.credit += s.credit;
    }
  }
  return total;
}

function depth(accounts: Account[], a: Account): number {
  const byId = new Map(accounts.map(x => [x.id, x]));
  let level = 1;
  for (let p = a.parentId ? byId.get(a.parentId) : undefined; p && level < 20; p = p.parentId ? byId.get(p.parentId) : undefined) level++;
  return level;
}

const amount = (units: bigint) => fromScaled(units, SCALE);
const split = (net: bigint) => ({
  debit: amount(net > 0n ? net : 0n),
  credit: amount(net < 0n ? -net : 0n)
});

async function sumsBetween(db: Database, companyId: string, start: string | undefined, end: string | undefined) {
  const opening = start ? await postedTotals(db, companyId, { before: start }) : new Map<string, { debit: bigint; credit: bigint }>();
  const movement = await postedTotals(db, companyId, { from: start, to: end });
  const own = new Map<string, Sums>();
  for (const id of new Set([...opening.keys(), ...movement.keys()])) {
    own.set(id, {
      openDebit: opening.get(id)?.debit ?? 0n,
      openCredit: opening.get(id)?.credit ?? 0n,
      debit: movement.get(id)?.debit ?? 0n,
      credit: movement.get(id)?.credit ?? 0n
    });
  }
  return own;
}

/** The chart with each account's balances for a fiscal year: opening (before the year), the year's debits and credits, closing. */
export async function chartWithBalances(db: Database, companyId: string, fiscalYear: number | undefined) {
  const periods = await loadPeriods(db, companyId);
  const year = fiscalYear ?? currentPostingPeriod(periods)?.row.fiscalYear ?? periods[periods.length - 1]?.row.fiscalYear;
  const inYear = periods.filter(p => p.row.fiscalYear === year);
  const start = inYear[0]?.startsOn;
  const end = inYear[inYear.length - 1]?.endsOn;
  const accounts = await loadAccounts(db, companyId);
  const totals = rollUp(accounts, await sumsBetween(db, companyId, start, end));
  return {
    fiscalYear: year ?? null,
    accounts: accounts.map(a => {
      const t = totals.get(a.id)!;
      const sign = debitNatured(a.accountClass) ? 1n : -1n;
      return {
        id: a.id,
        code: a.code,
        name: a.name,
        nameAr: a.nameAr,
        accountClass: a.accountClass,
        subClass: a.subClass,
        parentCode: accounts.find(p => p.id === a.parentId)?.code ?? null,
        level: depth(accounts, a),
        isPostable: !accounts.some(c => c.parentId === a.id),
        isReconcilable: a.isReconcilable,
        isActive: a.isActive,
        currency: a.currency?.trim() ?? null,
        description: a.description ?? '',
        opening: amount(sign * (t.openDebit - t.openCredit)),
        debit: amount(t.debit),
        credit: amount(t.credit),
        balance: amount(sign * (t.openDebit - t.openCredit + t.debit - t.credit))
      };
    })
  };
}

/** Trial balance for one period: opening, the period's movements and closing, per account, with totals over posting accounts. */
export async function trialBalance(db: Database, companyId: string, periodId: string | undefined) {
  const periods = await loadPeriods(db, companyId);
  const period = periodId ? periods.find(p => p.id === periodId) : (currentPostingPeriod(periods) ?? periods[periods.length - 1]);
  if (periodId && !period) throw notFound('Fiscal period');
  const accounts = await loadAccounts(db, companyId);
  const totals = rollUp(accounts, await sumsBetween(db, companyId, period?.startsOn, period?.endsOn));
  const rows = accounts.map(a => {
    const t = totals.get(a.id)!;
    const opening = split(t.openDebit - t.openCredit);
    const closing = split(t.openDebit - t.openCredit + t.debit - t.credit);
    const sign = debitNatured(a.accountClass) ? 1n : -1n;
    return {
      accountId: a.id,
      accountCode: a.code,
      accountName: a.name,
      accountClass: a.accountClass,
      level: depth(accounts, a),
      isPostable: !accounts.some(c => c.parentId === a.id),
      openingDebit: opening.debit,
      openingCredit: opening.credit,
      periodDebit: amount(t.debit),
      periodCredit: amount(t.credit),
      closingDebit: closing.debit,
      closingCredit: closing.credit,
      balance: amount(sign * (t.openDebit - t.openCredit + t.debit - t.credit))
    };
  });
  const posting = rows.filter(r => r.isPostable);
  const sum = (pick: (r: (typeof rows)[number]) => string) => amount(posting.reduce((s, r) => s + toScaled(pick(r), SCALE), 0n));
  const totalsRow = {
    openingDebit: sum(r => r.openingDebit),
    openingCredit: sum(r => r.openingCredit),
    periodDebit: sum(r => r.periodDebit),
    periodCredit: sum(r => r.periodCredit),
    closingDebit: sum(r => r.closingDebit),
    closingCredit: sum(r => r.closingCredit)
  };
  return {
    period: period
      ? {
          id: period.id,
          code: period.code,
          startsOn: period.startsOn,
          endsOn: period.endsOn,
          status: period.status
        }
      : null,
    rows,
    totals: totalsRow,
    balanced:
      totalsRow.openingDebit === totalsRow.openingCredit &&
      totalsRow.periodDebit === totalsRow.periodCredit &&
      totalsRow.closingDebit === totalsRow.closingCredit
  };
}

// ---------- reporting (plan T-16c) ----------

/** The year's financial statement totals, computed on exact decimals from the posting accounts (same rules as the web app). */
export async function financialStatements(db: Database, companyId: string, fiscalYear: number | undefined) {
  const chart = await chartWithBalances(db, companyId, fiscalYear);
  return {
    fiscalYear: chart.fiscalYear,
    totals: computeStatementTotals(
      chart.accounts.map(a => ({
        code: a.code,
        parentCode: a.parentCode,
        accountClass: a.accountClass,
        subClass: a.subClass,
        debit: a.debit,
        credit: a.credit,
        balance: a.balance
      }))
    )
  };
}

const LEDGER_LINE_LIMIT = 1000;

/**
 * Account ledger: the opening balance before `from`, then every posted line between `from` and `to` (inclusive) on the account
 * and its sub-accounts, in posting order, with a running balance in the account's natural sign. Defaults to the fiscal year
 * of the current open period.
 */
export async function accountLedger(db: Database, companyId: string, accountId: string, range: { from?: string; to?: string }) {
  const accounts = await loadAccounts(db, companyId);
  const account = accounts.find(a => a.id === accountId);
  if (!account) throw notFound('Account');
  const ids = new Set([account.id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const a of accounts) if (a.parentId && ids.has(a.parentId) && !ids.has(a.id)) (ids.add(a.id), (grew = true));
  }
  const periods = await loadPeriods(db, companyId);
  const year = currentPostingPeriod(periods)?.row.fiscalYear ?? periods[periods.length - 1]?.row.fiscalYear;
  const inYear = periods.filter(p => p.row.fiscalYear === year);
  const from = range.from ?? inYear[0]?.startsOn ?? '1900-01-01';
  const to = range.to ?? inYear[inYear.length - 1]?.endsOn ?? '2999-12-31';
  if (from > to) throw refused([`The ledger range starts (${from}) after it ends (${to})`]);

  const accountIds = [...ids];
  const posted = and(eq(journalEntries.companyId, companyId), eq(journalEntries.status, 'POSTED'), inArray(journalLines.accountId, accountIds));
  const [opening] = await db
    .select({ debit: sql<string>`coalesce(sum(${journalLines.baseDebit}), 0)::text`, credit: sql<string>`coalesce(sum(${journalLines.baseCredit}), 0)::text` })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(posted, lt(journalEntries.postingDate, from)));
  const rows = await db
    .select({ line: journalLines, entry: journalEntries, code: glAccounts.code, name: glAccounts.name })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .innerJoin(glAccounts, eq(glAccounts.id, journalLines.accountId))
    .where(and(posted, gte(journalEntries.postingDate, from), lte(journalEntries.postingDate, to)))
    .orderBy(asc(journalEntries.postingDate), asc(journalEntries.number), asc(journalLines.lineNo))
    .limit(LEDGER_LINE_LIMIT + 1);

  const sign = debitNatured(account.accountClass) ? 1n : -1n;
  const openingUnits = sign * (toScaled(normalizeDecimal(opening!.debit, SCALE), SCALE) - toScaled(normalizeDecimal(opening!.credit, SCALE), SCALE));
  let running = openingUnits;
  let debitTotal = 0n;
  let creditTotal = 0n;
  const lines = rows.slice(0, LEDGER_LINE_LIMIT).map(r => {
    const debit = toScaled(normalizeDecimal(r.line.baseDebit, SCALE), SCALE);
    const credit = toScaled(normalizeDecimal(r.line.baseCredit, SCALE), SCALE);
    running += sign * (debit - credit);
    debitTotal += debit;
    creditTotal += credit;
    return {
      journalId: r.entry.id,
      number: r.entry.number,
      postingDate: r.entry.postingDate,
      voucherType: r.entry.voucherType,
      reference: r.entry.reference,
      narration: r.entry.narration,
      lineNo: r.line.lineNo,
      accountCode: r.code,
      accountName: r.name,
      description: r.line.description,
      debit: amount(debit),
      credit: amount(credit),
      runningBalance: amount(running)
    };
  });
  return {
    account: { id: account.id, code: account.code, name: account.name, accountClass: account.accountClass },
    from,
    to,
    opening: amount(openingUnits),
    debit: amount(debitTotal),
    credit: amount(creditTotal),
    closing: amount(running),
    lines,
    truncated: rows.length > LEDGER_LINE_LIMIT
  };
}
