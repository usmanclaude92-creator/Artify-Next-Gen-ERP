import { fromScaled, toScaled } from './decimal.ts';
import type { JournalLineInput } from './journal.ts';

// Fiscal period control and year-end closing (plan T-16b). Defaults D-31 and D-32 (owner decisions Q-3 and Q-9):
// - CLOSED is a soft close: nothing posts; it can be reopened with a reason. LOCKED is a hard close: nothing posts and the API
//   never reopens it. One status per period for the whole ledger (sub-ledgers follow the general ledger until they exist).
// - Periods close in calendar order and reopen in reverse order; a period is locked only after it is closed, also in order.
// - Year-end: every period of the year but the last is closed or locked and the last is open; the profit or loss of the year
//   is moved to retained earnings by a YEAR_END journal on the last day, then the last period is closed.

export type PeriodStatusValue = 'OPEN' | 'CLOSED' | 'LOCKED';
export const PERIOD_ACTIONS = ['CLOSE', 'REOPEN', 'LOCK'] as const;
export type PeriodAction = (typeof PERIOD_ACTIONS)[number];

export interface CalendarPeriod {
  id: string;
  /** For messages, for example "2026-07". */
  code: string;
  fiscalYear: number;
  periodNo: number;
  startsOn: string;
  endsOn: string;
  status: PeriodStatusValue;
}

const byStart = <P extends CalendarPeriod>(periods: readonly P[]) => [...periods].sort((a, b) => a.startsOn.localeCompare(b.startsOn));

/** Why `action` cannot be applied to the period `targetId`; empty when it can. */
export function checkPeriodTransition(periods: readonly CalendarPeriod[], targetId: string, action: PeriodAction): string[] {
  const sorted = byStart(periods);
  const target = sorted.find(p => p.id === targetId);
  if (!target) return ['The fiscal period does not exist in this company'];
  const earlier = sorted.filter(p => p.startsOn < target.startsOn);
  const later = sorted.filter(p => p.startsOn > target.startsOn);
  const list = (ps: readonly CalendarPeriod[]) => ps.map(p => p.code).join(', ');
  switch (action) {
    case 'CLOSE': {
      if (target.status !== 'OPEN') return [`Period ${target.code} is already ${target.status.toLowerCase()}`];
      const open = earlier.filter(p => p.status === 'OPEN');
      return open.length ? [`Close the earlier open periods first (${list(open)}); periods close in order`] : [];
    }
    case 'REOPEN': {
      if (target.status === 'LOCKED') return [`Period ${target.code} is locked (hard close) and cannot be reopened`];
      if (target.status === 'OPEN') return [`Period ${target.code} is already open`];
      const closed = later.filter(p => p.status !== 'OPEN');
      return closed.length ? [`Reopen the later periods first (${list(closed)}); periods reopen in reverse order`] : [];
    }
    case 'LOCK': {
      if (target.status === 'LOCKED') return [`Period ${target.code} is already locked`];
      if (target.status === 'OPEN') return [`Close period ${target.code} before locking it`];
      const unlocked = earlier.filter(p => p.status !== 'LOCKED');
      return unlocked.length ? [`Lock the earlier periods first (${list(unlocked)}); periods lock in order`] : [];
    }
  }
}

/** The status a period moves to. */
export const statusAfter = (action: PeriodAction): PeriodStatusValue => (action === 'REOPEN' ? 'OPEN' : action === 'CLOSE' ? 'CLOSED' : 'LOCKED');

/** The year-end period of `fiscalYear` when the year is ready to be closed, or the reasons it is not. */
export function checkYearEndReady<P extends CalendarPeriod>(periods: readonly P[], fiscalYear: number): { ok: true; last: P } | { ok: false; errors: string[] } {
  const year = byStart(periods.filter(p => p.fiscalYear === fiscalYear));
  if (year.length === 0) return { ok: false, errors: [`Fiscal year ${fiscalYear} has no periods`] };
  const last = year[year.length - 1]!;
  const errors: string[] = [];
  const open = year.slice(0, -1).filter(p => p.status === 'OPEN');
  if (open.length) errors.push(`Close every period of ${fiscalYear} except the last before the year-end closing (still open: ${open.map(p => p.code).join(', ')})`);
  if (last.status !== 'OPEN') errors.push(`The last period ${last.code} is ${last.status.toLowerCase()}; the closing journal is posted in it, so it must be open`);
  return errors.length ? { ok: false, errors } : { ok: true, last };
}

export interface ProfitAndLossBalance {
  accountCode: string;
  accountClass: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  /** Base-currency debits minus credits at the year end. */
  net: string;
}

/**
 * Closing lines: every revenue and expense account is brought to zero and the net result goes to retained earnings
 * (a profit is credited to it, a loss debited). Empty when there is nothing to close.
 */
export function yearEndClosingLines(balances: readonly ProfitAndLossBalance[], retainedEarningsCode: string, scale: number, fiscalYear: number): JournalLineInput[] {
  const lines: JournalLineInput[] = [];
  let total = 0n;
  for (const b of [...balances].sort((x, y) => x.accountCode.localeCompare(y.accountCode))) {
    if (b.accountClass !== 'REVENUE' && b.accountClass !== 'EXPENSE') continue;
    const net = toScaled(b.net, scale);
    if (net === 0n) continue;
    total += net;
    const amount = fromScaled(net < 0n ? -net : net, scale);
    lines.push({ accountCode: b.accountCode, debit: net < 0n ? amount : '0', credit: net > 0n ? amount : '0', description: `Year-end closing ${fiscalYear}` });
  }
  if (lines.length === 0) return [];
  if (total !== 0n) {
    const amount = fromScaled(total < 0n ? -total : total, scale);
    lines.push({ accountCode: retainedEarningsCode, debit: total > 0n ? amount : '0', credit: total < 0n ? amount : '0', description: `Result of ${fiscalYear} to retained earnings` });
  }
  return lines;
}
