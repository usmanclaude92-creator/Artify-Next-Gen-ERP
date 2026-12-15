import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { checkPeriodTransition, checkYearEndReady, normalizeDecimal, statusAfter, yearEndClosingLines, type PeriodAction } from '@artify/domain';
import { writeAudit } from '../db/audit.ts';
import type { Database } from '../db/connect.ts';
import { financeSettings, fiscalPeriods, glAccounts, journalEntries, journalLines } from '../db/schema.ts';
import { conflict, notFound } from '../errors.ts';
import type { Session } from '../session.ts';
import { getJournal, loadPeriods, periodCode, postSystemJournal, refused, type JournalDto } from './ledger.ts';

// Plan T-16b: fiscal period control and year-end closing on the server (defaults D-31 and D-32, owner decisions Q-3 and Q-9).

type Period = typeof fiscalPeriods.$inferSelect;

export const periodDto = (p: Period) => ({
  id: p.id,
  code: periodCode(p),
  fiscalYear: p.fiscalYear,
  periodNo: p.periodNo,
  startsOn: p.startsOn,
  endsOn: p.endsOn,
  status: p.status,
  statusChangedAt: p.statusChangedAt?.toISOString() ?? null,
  statusNote: p.statusNote ?? null
});

const auditPeriod = (tx: Database, session: Session, companyId: string, p: Period, action: string, before: unknown, after: unknown) =>
  writeAudit(tx, {
    tenantId: session.tenantId,
    companyId,
    actorUserId: session.user.id,
    actorLabel: session.actorLabel,
    entity: 'fiscal_period',
    entityId: p.id,
    action,
    before,
    after,
    requestId: session.requestId
  });

/** Takes every period of the company FOR UPDATE, so period changes and postings of one company happen one at a time. */
async function lockedPeriods(tx: Database, companyId: string) {
  const rows = await tx.select().from(fiscalPeriods).where(eq(fiscalPeriods.companyId, companyId)).orderBy(asc(fiscalPeriods.startsOn)).for('update');
  return rows.map(p => ({ ...p, code: periodCode(p), row: p }));
}

async function setStatus(tx: Database, session: Session, companyId: string, p: Period, action: PeriodAction | 'YEAR_END_CLOSE', status: Period['status'], note: string | null) {
  const [after] = await tx
    .update(fiscalPeriods)
    .set({ status, statusChangedBy: session.user.id, statusChangedAt: new Date(), statusNote: note })
    .where(and(eq(fiscalPeriods.id, p.id), eq(fiscalPeriods.status, p.status)))
    .returning();
  if (!after) throw conflict('period_changed', `Period ${periodCode(p)} was changed by someone else; reload and try again`);
  await auditPeriod(tx, session, companyId, p, action, { status: p.status }, { status, note });
  return after;
}

/** Closes, reopens or locks one period after checking the order rules; a reopening needs a reason. */
export async function changePeriodStatus(db: Database, session: Session, companyId: string, periodId: string, action: PeriodAction, reason: string | undefined) {
  if (action === 'REOPEN' && !reason) throw refused(['Give a reason for reopening the period; it is kept in the audit trail']);
  return db.transaction(async tx => {
    const periods = await lockedPeriods(tx, companyId);
    const target = periods.find(p => p.id === periodId);
    if (!target) throw notFound('Fiscal period');
    const errors = checkPeriodTransition(periods, periodId, action);
    if (errors.length) throw refused(errors);
    return periodDto(await setStatus(tx, session, companyId, target.row, action, statusAfter(action), reason ?? null));
  });
}

/** Adds the twelve calendar months of `fiscalYear` as open periods (default D-31: January to December, no adjustment period). */
export async function openFiscalYear(db: Database, session: Session, companyId: string, fiscalYear: number) {
  return db.transaction(async tx => {
    const periods = await lockedPeriods(tx, companyId);
    if (periods.some(p => p.fiscalYear === fiscalYear)) throw conflict('fiscal_year_exists', `Fiscal year ${fiscalYear} already has periods`);
    const latest = periods.reduce((max, p) => Math.max(max, p.fiscalYear), 0);
    if (latest && fiscalYear !== latest + 1) throw refused([`Fiscal years are added in sequence: the next one is ${latest + 1}`]);
    const rows = Array.from({ length: 12 }, (_, i) => {
      const month = String(i + 1).padStart(2, '0');
      const last = new Date(Date.UTC(fiscalYear, i + 1, 0)).getUTCDate();
      return { companyId, fiscalYear, periodNo: i + 1, startsOn: `${fiscalYear}-${month}-01`, endsOn: `${fiscalYear}-${month}-${String(last).padStart(2, '0')}`, status: 'OPEN' as const };
    });
    const created = await tx.insert(fiscalPeriods).values(rows).returning();
    await writeAudit(tx, {
      tenantId: session.tenantId,
      companyId,
      actorUserId: session.user.id,
      actorLabel: session.actorLabel,
      entity: 'fiscal_year',
      entityId: String(fiscalYear),
      action: 'CREATE',
      before: null,
      after: { fiscalYear, periods: created.length },
      requestId: session.requestId
    });
    return created.sort((a, b) => a.periodNo - b.periodNo).map(periodDto);
  });
}

export async function loadSettings(db: Database, companyId: string) {
  const [row] = await db.select().from(financeSettings).where(eq(financeSettings.companyId, companyId));
  return row;
}

/**
 * Year-end closing (default D-32): with periods 1 to 11 closed and period 12 open, posts a YEAR_END journal on the last day that
 * brings every revenue and expense account to zero against retained earnings (from the finance settings), then closes the last
 * period. Refused when the year already has a year-end journal that is not reversed. No statutory reserve transfer is made.
 */
export async function closeFiscalYear(db: Database, session: Session, companyId: string, fiscalYear: number): Promise<{ journal: JournalDto | null; period: ReturnType<typeof periodDto> }> {
  return db.transaction(async tx => {
    const periods = await lockedPeriods(tx, companyId);
    const ready = checkYearEndReady(periods, fiscalYear);
    if (!ready.ok) throw refused(ready.errors);
    const last = ready.last;
    const yearStart = periods.filter(p => p.fiscalYear === fiscalYear)[0]!.startsOn;

    const closings = await tx
      .select({ id: journalEntries.id, number: journalEntries.number })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.voucherType, 'YEAR_END'),
          eq(journalEntries.status, 'POSTED'),
          sql`${journalEntries.reversalOf} IS NULL`,
          sql`${journalEntries.postingDate} BETWEEN ${yearStart} AND ${last.endsOn}`,
          sql`NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversal_of = ${journalEntries.id})`
        )
      );
    if (closings.length) throw conflict('year_already_closed', `Fiscal year ${fiscalYear} already has a year-end closing journal (${closings.map(c => c.number).join(', ')}); reverse it first to close the year again`);

    const settings = await loadSettings(tx, companyId);
    if (!settings) throw refused(['Set the retained earnings account in the finance settings first']);
    const [retained] = await tx.select().from(glAccounts).where(eq(glAccounts.id, settings.retainedEarningsAccountId));

    // Cumulative profit and loss balances at the year end, per posting account (prior years are already closed to zero).
    const rows = await tx
      .select({
        accountCode: glAccounts.code,
        accountClass: glAccounts.accountClass,
        net: sql<string>`coalesce(sum(${journalLines.baseDebit} - ${journalLines.baseCredit}), 0)::text`
      })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .innerJoin(glAccounts, eq(glAccounts.id, journalLines.accountId))
      .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.status, 'POSTED'), lte(journalEntries.postingDate, last.endsOn), inArray(glAccounts.accountClass, ['REVENUE', 'EXPENSE'])))
      .groupBy(glAccounts.code, glAccounts.accountClass);
    const lines = yearEndClosingLines(
      rows.map(r => ({ accountCode: r.accountCode, accountClass: r.accountClass, net: normalizeDecimal(r.net, 3) })),
      retained!.code,
      3,
      fiscalYear
    );

    let journal: JournalDto | null = null;
    if (lines.length) {
      journal = await postSystemJournal(
        tx,
        session,
        companyId,
        {
          voucherType: 'YEAR_END',
          date: last.endsOn,
          period: last,
          reference: `YEAR-END-${fiscalYear}`,
          narration: `Fiscal year ${fiscalYear} closing: revenue and expense accounts to zero, result to ${retained!.code} ${retained!.name}`
        },
        lines,
        'YEAR_END_CLOSE',
        { fiscalYear }
      );
    }
    const closed = await setStatus(tx, session, companyId, last.row, 'YEAR_END_CLOSE', 'CLOSED', `Year-end closing ${fiscalYear}${journal ? ` (${journal.number})` : ''}`);
    return { journal: journal ? await getJournal(tx, companyId, journal.id) : null, period: periodDto(closed) };
  });
}

/** Periods of the company with their status history fields (for the period-end screen). */
export async function listPeriods(db: Database, companyId: string) {
  return (await loadPeriods(db, companyId)).map(p => periodDto(p.row));
}
