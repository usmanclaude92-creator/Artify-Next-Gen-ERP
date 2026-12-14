// ==========================================
// Journal validation (plan T-02)
// Pure functions: nothing here touches React state, so the rules are easy to test and to re-implement
// on the server (decimal strings, same rules) when the ledger moves to the API.
// ==========================================
import type { ChartOfAccount, CurrencyRate, FiscalPeriod, JournalEntry, JournalLine } from '../types/financeTypes';
import { currencyDecimals, formatAmount } from '@/src/utils/money';

export interface PostingContext {
  accounts: ChartOfAccount[];
  periods: FiscalPeriod[];
  rates: CurrencyRate[];
  baseCurrency: string;
}

export type NewJournalEntry = Omit<JournalEntry, 'id' | 'voucherNumber'>;

// The web tsconfig is not strict, so narrow with `result.ok === false` (a bare `!result.ok` does not narrow).
export type PrepareResult<T> = { ok: true; entry: T } | { ok: false; errors: string[] };
/** What the store returns for add, post and reverse: the stored voucher, or why it was refused. */
export type PostingResult = PrepareResult<JournalEntry>;

/** Statuses a voucher may be posted from. POSTED is final; REJECTED and CANCELLED never post. */
export const POSTABLE_STATUSES: readonly JournalEntry['status'][] = ['DRAFT', 'SUBMITTED', 'APPROVED'];

const round = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};
const toMinor = (value: number, decimals: number): number => Math.round(value * 10 ** decimals);

// ---------- fiscal calendar helpers ----------

export const findPeriodByCode = (periods: FiscalPeriod[], code: string) => periods.find(p => p.periodCode === code);
export const findPeriodForDate = (periods: FiscalPeriod[], date: string) =>
  periods.find(p => date >= p.startDate && date <= p.endDate);

/** The period new postings go to: the earliest period whose general ledger is still open. */
export const currentPostingPeriod = (periods: FiscalPeriod[]): FiscalPeriod | undefined =>
  periods.filter(p => p.glStatus === 'OPEN').sort((a, b) => a.startDate.localeCompare(b.startDate))[0];

/** Today if it falls inside the period, otherwise the nearest day of the period (keeps date and period consistent). */
export const postingDateFor = (period: FiscalPeriod, today: string = new Date().toISOString().slice(0, 10)): string =>
  today < period.startDate ? period.startDate : today > period.endDate ? period.endDate : today;

const SUBLEDGER_STATUS: Partial<Record<JournalEntry['voucherType'], 'apStatus' | 'arStatus'>> = {
  AP_INVOICE: 'apStatus',
  AR_INVOICE: 'arStatus',
  RECEIPT: 'arStatus'
};

// ---------- accounts ----------

/** Accounts with sub-accounts are headers or control accounts: they carry roll-ups and cannot be posted to. */
export const childCodes = (accounts: ChartOfAccount[], code: string): string[] =>
  accounts.filter(a => a.parentCode === code).map(a => a.code);

// ---------- normalise and validate ----------

/**
 * Validates a voucher and returns the normalised copy that is safe to store.
 *
 * Always checked (also for drafts): amounts are numbers, never negative, one-sided per line; accounts exist,
 * are active and are not header/control accounts.
 * Checked when `post` is true: at least two lines with amounts; debits equal credits in the base currency;
 * the fiscal period exists, is open (general ledger and, for AP/AR vouchers, the sub-ledger) and contains the posting date.
 *
 * Normalisation: amounts are rounded to their currency's decimals; blank lines are dropped; base amounts are
 * derived as amount x rate (never taken from the caller) and rounded to the base currency; the voucher header is
 * expressed in the base currency. A foreign-currency line without a usable rate takes the rate table value.
 */
export function prepareJournalEntry<T extends NewJournalEntry>(
  entry: T,
  ctx: PostingContext,
  options: { post: boolean }
): PrepareResult<T> {
  const errors: string[] = [];
  const base = ctx.baseCurrency;
  const baseDecimals = currencyDecimals(base);
  const lines: JournalLine[] = [];

  entry.lines.forEach((line, index) => {
    const n = index + 1;
    const where = `Line ${n}`;
    let valid = true;

    if (!Number.isFinite(line.debit) || !Number.isFinite(line.credit)) {
      errors.push(`${where}: amounts must be numbers`);
      return;
    }
    if (line.debit < 0 || line.credit < 0) {
      errors.push(`${where}: negative amounts are not allowed; enter the amount on the opposite side (or reverse the voucher)`);
      valid = false;
    }
    if (line.debit > 0 && line.credit > 0) {
      errors.push(`${where}: a line is either a debit or a credit, not both`);
      valid = false;
    }

    const account =
      ctx.accounts.find(a => a.code === line.accountCode) ?? ctx.accounts.find(a => a.id === line.accountId);
    if (!account) {
      errors.push(`${where}: account ${line.accountCode || line.accountId || '(none)'} does not exist`);
      valid = false;
    } else {
      if (!account.isActive) {
        errors.push(`${where}: account ${account.code} ${account.name} is inactive`);
        valid = false;
      }
      const children = childCodes(ctx.accounts, account.code);
      if (children.length > 0) {
        errors.push(`${where}: account ${account.code} ${account.name} is a header/control account; post to a sub-account (${children.join(', ')})`);
        valid = false;
      }
    }

    const currency = line.currency || entry.currency || base;
    const decimals = currencyDecimals(currency);
    const debit = round(Math.max(line.debit, 0), decimals);
    const credit = round(Math.max(line.credit, 0), decimals);

    // A fully blank line is ignored (the form adds empty rows), but only once it is otherwise valid.
    if (valid && debit === 0 && credit === 0) return;

    let rate = 1;
    if (currency !== base) {
      const supplied = Number.isFinite(line.exchangeRate) && line.exchangeRate > 0 && line.exchangeRate !== 1 ? line.exchangeRate : undefined;
      const tabled = ctx.rates.find(r => r.currencyCode === currency && !r.isBaseCurrency)?.inverseRate;
      const resolved = supplied ?? tabled;
      if (!resolved || !(resolved > 0)) {
        errors.push(`${where}: no exchange rate from ${currency} to ${base}`);
        valid = false;
      } else {
        rate = resolved;
      }
    }

    if (!valid || !account) return;
    lines.push({
      ...line,
      accountId: account.id,
      accountCode: account.code,
      accountName: account.name,
      currency,
      exchangeRate: rate,
      debit,
      credit,
      baseDebit: round(debit * rate, baseDecimals),
      baseCredit: round(credit * rate, baseDecimals)
    });
  });

  const totalDebit = round(lines.reduce((s, l) => s + l.baseDebit, 0), baseDecimals);
  const totalCredit = round(lines.reduce((s, l) => s + l.baseCredit, 0), baseDecimals);

  if (options.post) {
    if (errors.length === 0 && lines.length < 2) {
      errors.push('A voucher needs at least two lines with amounts');
    }
    if (errors.length === 0 && toMinor(totalDebit, baseDecimals) !== toMinor(totalCredit, baseDecimals)) {
      const diff = Math.abs(totalDebit - totalCredit);
      errors.push(
        `The voucher is not balanced: debits ${formatAmount(totalDebit, base)} against credits ${formatAmount(totalCredit, base)} (difference ${formatAmount(diff, base)})`
      );
    }

    const byCode = findPeriodByCode(ctx.periods, entry.period);
    const byDate = findPeriodForDate(ctx.periods, entry.postingDate);
    if (byCode && (!byDate || byDate.id !== byCode.id)) {
      errors.push(`Posting date ${entry.postingDate} is outside period ${byCode.periodCode} (${byCode.startDate} to ${byCode.endDate})`);
    } else if (!byCode && byDate) {
      errors.push(`Posting date ${entry.postingDate} belongs to period ${byDate.periodCode}, not ${entry.period}`);
    } else if (!byCode && !byDate && entry.voucherType !== 'YEAR_END') {
      // Year-end closing entries may target a fiscal year whose calendar has not been loaded (the demo calendar is partial).
      errors.push(`No fiscal period is defined for ${entry.period} (posting date ${entry.postingDate})`);
    }
    const period = byCode ?? byDate;
    if (period && byCode && byDate && byCode.id === byDate.id) {
      if (period.glStatus !== 'OPEN') {
        errors.push(
          `Period ${period.periodCode} is ${period.glStatus === 'HARD_CLOSED' ? 'hard-closed' : 'soft-closed'} in the general ledger; reopen it or post to an open period`
        );
      }
      const subledger = SUBLEDGER_STATUS[entry.voucherType];
      if (subledger && period[subledger] !== 'OPEN') {
        errors.push(`Period ${period.periodCode} is closed for ${subledger === 'apStatus' ? 'accounts payable' : 'accounts receivable'} postings`);
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    entry: { ...entry, currency: base, lines, totalDebit, totalCredit }
  };
}

/** One line for a toast: the first reasons a voucher was refused. */
export const describeRefusal = (errors: string[], limit = 3): string =>
  `Not posted: ${errors.slice(0, limit).join('; ')}${errors.length > limit ? ` (and ${errors.length - limit} more)` : ''}`;
