import { compareDecimal, fromScaled, isDecimal, multiplyDecimal, sumDecimals, toScaled } from './decimal.ts';

// Server-side posting rules for a journal voucher (plan T-16a). A port of the web app's `prepareJournalEntry`
// (src/modules/finance/services/financeValidation.ts, T-02) onto exact decimal strings, so the API enforces the same
// rules whoever calls it. Pure: no database, no clock. Deliberate differences from the web version:
//  - an amount with more decimals than its currency allows is refused, not silently rounded (a ledger never guesses);
//  - amounts and rates are decimal strings, so nothing is ever a floating-point number.

export type PeriodStatus = 'OPEN' | 'SOFT_CLOSED' | 'HARD_CLOSED';

export interface JournalAccount {
  code: string;
  name: string;
  isActive: boolean;
  /** False for header and control accounts (they have sub-accounts): they carry roll-ups and cannot be posted to. */
  isPosting: boolean;
  /** Needed only for the message "post to a sub-account (...)". */
  childCodes?: string[];
}

export interface JournalPeriod {
  code: string;
  startsOn: string;
  endsOn: string;
  gl: PeriodStatus;
  /** Sub-ledger status, checked for AP and AR vouchers. Absent means not restricted. */
  ap?: PeriodStatus;
  ar?: PeriodStatus;
}

export interface JournalLineInput {
  accountCode: string;
  debit: string;
  credit: string;
  /** Defaults to the voucher currency, then the base currency. */
  currency?: string;
  /** Rate to the base currency. Absent or "1" for a foreign currency means: use the rate table. */
  exchangeRate?: string;
  description?: string;
}

export interface JournalInput {
  voucherType: string;
  /** Period code, for example "2026-03". */
  period: string;
  /** YYYY-MM-DD. */
  postingDate: string;
  currency?: string;
  lines: JournalLineInput[];
}

export interface JournalContext {
  baseCurrency: string;
  /** Decimals per currency code (OMR 3, USD 2). A currency missing here is refused. */
  decimals: Record<string, number>;
  accounts: JournalAccount[];
  periods: JournalPeriod[];
  /** Table rate from a currency to the base currency, as a decimal string. */
  rates: Record<string, string>;
}

export interface PreparedLine {
  accountCode: string;
  accountName: string;
  currency: string;
  exchangeRate: string;
  debit: string;
  credit: string;
  baseDebit: string;
  baseCredit: string;
  description: string;
}

export type PreparedJournal = { ok: true; lines: PreparedLine[]; totalDebit: string; totalCredit: string } | { ok: false; errors: string[] };

const SUBLEDGER: Record<string, 'ap' | 'ar'> = { AP_INVOICE: 'ap', AR_INVOICE: 'ar', RECEIPT: 'ar' };

const decimalsOf = (digits: string) => (digits.includes('.') ? digits.split('.')[1]!.length : 0);

export function prepareJournal(input: JournalInput, ctx: JournalContext, options: { post: boolean }): PreparedJournal {
  const errors: string[] = [];
  const base = ctx.baseCurrency;
  const baseDecimals = ctx.decimals[base];
  if (baseDecimals === undefined) return { ok: false, errors: [`The base currency ${base} has no decimal setting`] };
  const lines: PreparedLine[] = [];

  input.lines.forEach((line, index) => {
    const where = `Line ${index + 1}`;
    let valid = true;
    if (!isDecimal(line.debit) || !isDecimal(line.credit) || decimalsOf(line.debit) > 12 || decimalsOf(line.credit) > 12) {
      errors.push(`${where}: amounts must be decimal numbers`);
      return;
    }
    const negative = line.debit.startsWith('-') || line.credit.startsWith('-');
    if (negative) {
      errors.push(`${where}: negative amounts are not allowed; enter the amount on the opposite side (or reverse the voucher)`);
      valid = false;
    }
    const debitPositive = compareDecimal(line.debit, '0', 12) > 0;
    const creditPositive = compareDecimal(line.credit, '0', 12) > 0;
    if (debitPositive && creditPositive) {
      errors.push(`${where}: a line is either a debit or a credit, not both`);
      valid = false;
    }

    const account = ctx.accounts.find(a => a.code === line.accountCode);
    if (!account) {
      errors.push(`${where}: account ${line.accountCode || '(none)'} does not exist`);
      valid = false;
    } else {
      if (!account.isActive) {
        errors.push(`${where}: account ${account.code} ${account.name} is inactive`);
        valid = false;
      }
      if (!account.isPosting) {
        const children = account.childCodes?.length ? ` (${account.childCodes.join(', ')})` : '';
        errors.push(`${where}: account ${account.code} ${account.name} is a header/control account; post to a sub-account${children}`);
        valid = false;
      }
    }

    const currency = line.currency || input.currency || base;
    const decimals = ctx.decimals[currency];
    if (decimals === undefined) {
      errors.push(`${where}: currency ${currency} is not supported`);
      return;
    }
    if (decimalsOf(line.debit) > decimals || decimalsOf(line.credit) > decimals) {
      errors.push(`${where}: ${currency} amounts have at most ${decimals} decimal places`);
      return;
    }
    const debit = negative ? '0' : fromScaled(toScaled(line.debit, decimals), decimals);
    const credit = negative ? '0' : fromScaled(toScaled(line.credit, decimals), decimals);

    // A fully blank line is ignored (forms add empty rows), but only once it is otherwise valid.
    if (valid && toScaled(debit, decimals) === 0n && toScaled(credit, decimals) === 0n) return;

    let rate = '1';
    if (currency !== base) {
      const supplied = line.exchangeRate && isDecimal(line.exchangeRate) && decimalsOf(line.exchangeRate) <= 12 && compareDecimal(line.exchangeRate, '0', 12) > 0 && compareDecimal(line.exchangeRate, '1', 12) !== 0 ? line.exchangeRate : undefined;
      const resolved = supplied ?? ctx.rates[currency];
      if (!resolved || !isDecimal(resolved) || decimalsOf(resolved) > 12 || compareDecimal(resolved, '0', 12) <= 0) {
        errors.push(`${where}: no exchange rate from ${currency} to ${base}`);
        valid = false;
      } else {
        rate = resolved;
      }
    }
    if (!valid || !account) return;
    lines.push({
      accountCode: account.code,
      accountName: account.name,
      currency,
      exchangeRate: rate,
      debit,
      credit,
      baseDebit: multiplyDecimal(debit, rate, baseDecimals),
      baseCredit: multiplyDecimal(credit, rate, baseDecimals),
      description: line.description ?? ''
    });
  });

  const totalDebit = sumDecimals(lines.map(l => l.baseDebit), baseDecimals);
  const totalCredit = sumDecimals(lines.map(l => l.baseCredit), baseDecimals);

  if (options.post) {
    if (errors.length === 0 && lines.length < 2) errors.push('A voucher needs at least two lines with amounts');
    if (errors.length === 0 && compareDecimal(totalDebit, totalCredit, baseDecimals) !== 0) {
      const diff = fromScaled(toScaled(totalDebit, baseDecimals) - toScaled(totalCredit, baseDecimals), baseDecimals).replace('-', '');
      errors.push(`The voucher is not balanced: debits ${totalDebit} against credits ${totalCredit} ${base} (difference ${diff})`);
    }

    const byCode = ctx.periods.find(p => p.code === input.period);
    const byDate = ctx.periods.find(p => input.postingDate >= p.startsOn && input.postingDate <= p.endsOn);
    if (byCode && (!byDate || byDate.code !== byCode.code)) {
      errors.push(`Posting date ${input.postingDate} is outside period ${byCode.code} (${byCode.startsOn} to ${byCode.endsOn})`);
    } else if (!byCode && byDate) {
      errors.push(`Posting date ${input.postingDate} belongs to period ${byDate.code}, not ${input.period}`);
    } else if (!byCode && !byDate && input.voucherType !== 'YEAR_END') {
      // Year-end closing entries may target a fiscal year whose calendar has not been loaded.
      errors.push(`No fiscal period is defined for ${input.period} (posting date ${input.postingDate})`);
    }
    const period = byCode ?? byDate;
    if (period && byCode && byDate && byCode.code === byDate.code) {
      if (period.gl !== 'OPEN') {
        errors.push(`Period ${period.code} is ${period.gl === 'HARD_CLOSED' ? 'hard-closed' : 'soft-closed'} in the general ledger; reopen it or post to an open period`);
      }
      const sub = SUBLEDGER[input.voucherType];
      if (sub && period[sub] !== undefined && period[sub] !== 'OPEN') {
        errors.push(`Period ${period.code} is closed for ${sub === 'ap' ? 'accounts payable' : 'accounts receivable'} postings`);
      }
    }
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, lines, totalDebit, totalCredit };
}
