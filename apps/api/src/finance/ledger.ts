import { and, asc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import {
  checkPostingPeriod,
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
import { companies, currencies, fiscalPeriods, glAccounts, journalEntries, journalLines } from '../db/schema.ts';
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

/** What the journal rules need: base currency, currency decimals and the chart with each account's sub-accounts. */
async function ledgerContext(db: Database, companyId: string) {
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
    childCodes: accounts.filter(c => c.parentId === a.id).map(c => c.code)
  }));
  return {
    baseCurrency: company.baseCurrency.trim(),
    currencyScale: (code: string) => scales.get(code),
    accounts: ledgerAccounts,
    codeById
  };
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
          description: l.line.description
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

/** Runs the database's deferred posting checks now, so a violation is reported to the caller instead of failing the commit. */
async function checkNow(tx: Database) {
  try {
    await tx.execute(sql`set constraints all immediate`);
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
  totals: { debit: string; credit: string }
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
        description: l.description
      }))
    );
  }
  return entry!.id;
}

/** Moves a journal to POSTED in one guarded statement, so two simultaneous posts cannot both win. */
async function markPosted(tx: Database, session: Session, id: string, number: string, periodId: string) {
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

/** Creates a draft journal, or creates and posts it in one transaction (nothing is stored when posting is refused). */
export async function createJournal(db: Database, session: Session, companyId: string, input: CreateJournalInput): Promise<JournalDto> {
  const ctx = await ledgerContext(db, companyId);
  const prepared = prepareJournalLines(input.lines, ctx, { post: input.post });
  const errors = prepared.ok ? [] : [...prepared.errors];
  let period: (PostingPeriod & { row: Period }) | undefined;
  if (input.post) {
    period = (await loadPeriods(db, companyId)).find(p => input.postingDate >= p.startsOn && input.postingDate <= p.endsOn);
    errors.push(...checkPostingPeriod(input.postingDate, period));
  }
  if (errors.length > 0 || !prepared.ok) throw refused(errors);

  return db.transaction(async tx => {
    const id = await insertJournal(tx, session, companyId, { ...input, currency: ctx.baseCurrency }, prepared.lines, {
      debit: prepared.totalDebit,
      credit: prepared.totalCredit
    });
    const draft = await getJournal(tx, companyId, id);
    await audit(tx, session, companyId, id, 'CREATE', null, summary(draft));
    if (!input.post) return draft;
    await markPosted(tx, session, id, draft.number, period!.id);
    const posted = await getJournal(tx, companyId, id);
    await audit(tx, session, companyId, id, 'POST', { status: draft.status }, summary(posted));
    return posted;
  });
}

/** Posts a draft (or submitted or approved) journal after checking it again against today's chart and periods. */
export async function postJournal(db: Database, session: Session, companyId: string, id: string): Promise<JournalDto> {
  const before = await getJournal(db, companyId, id);
  if (before.status === 'POSTED') throw conflict('journal_already_posted', `${before.number} is already posted`);
  if (!['DRAFT', 'SUBMITTED', 'APPROVED'].includes(before.status)) throw refused([`${before.number} is ${before.status.toLowerCase()} and cannot be posted`]);
  const ctx = await ledgerContext(db, companyId);
  const prepared = prepareJournalLines(
    before.lines.map(l => ({
      accountCode: l.accountCode,
      debit: l.debit,
      credit: l.credit,
      currency: l.currency,
      description: l.description
    })),
    ctx,
    { post: true }
  );
  const period = (await loadPeriods(db, companyId)).find(p => before.postingDate >= p.startsOn && before.postingDate <= p.endsOn);
  const errors = [...(prepared.ok ? [] : prepared.errors), ...checkPostingPeriod(before.postingDate, period)];
  if (errors.length > 0) throw refused(errors);

  return db.transaction(async tx => {
    await markPosted(tx, session, id, before.number, period!.id);
    const posted = await getJournal(tx, companyId, id);
    await audit(tx, session, companyId, id, 'POST', { status: before.status }, summary(posted));
    return posted;
  });
}

/** Posts an equal and opposite journal in the earliest open period and links it to the original, which is never changed. */
export async function reverseJournal(db: Database, session: Session, companyId: string, id: string, reason: string | undefined): Promise<JournalDto> {
  const original = await getJournal(db, companyId, id);
  if (original.status !== 'POSTED') throw refused([`${original.number} is not posted; only posted vouchers can be reversed`]);
  if (original.reversedBy) throw conflict('journal_already_reversed', `${original.number} has already been reversed`);
  if (original.reversalOf) throw refused([`${original.number} is itself a reversal and cannot be reversed again`]);
  const period = currentPostingPeriod(await loadPeriods(db, companyId));
  if (!period) throw refused(['There is no open fiscal period to post the reversal to']);
  const date = postingDateFor(period, today());
  const ctx = await ledgerContext(db, companyId);
  const prepared = prepareJournalLines(reversalLines(original.lines.map(l => ({ ...l, lineNo: l.lineNo, rate: l.rate }))), ctx, { post: true });
  if (!prepared.ok) throw refused(prepared.errors);

  try {
    return await db.transaction(async tx => {
      const newId = await insertJournal(
        tx,
        session,
        companyId,
        {
          voucherType: original.voucherType,
          voucherDate: date,
          postingDate: date,
          currency: ctx.baseCurrency,
          reference: `REV-${original.number}`,
          narration: `Reversal of ${original.number}${reason ? `: ${reason}` : ''}`,
          reversalOf: original.id
        },
        prepared.lines,
        { debit: prepared.totalDebit, credit: prepared.totalCredit }
      );
      const number = (await tx.select({ n: journalEntries.number }).from(journalEntries).where(eq(journalEntries.id, newId)))[0]!.n;
      await markPosted(tx, session, newId, number, period.id);
      const reversal = await getJournal(tx, companyId, newId);
      await audit(tx, session, companyId, newId, 'REVERSE', { reverses: original.number }, summary(reversal));
      return reversal;
    });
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
