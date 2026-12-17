import { convertToBase, isValidRate } from './fx.ts';
import { compareDecimal, decimalPlaces, formatDecimal, isDecimal, isZeroDecimal, normalizeDecimal, subtractDecimal, sumDecimal, toScaled } from './decimal.ts';

// Journal rules for the server ledger (plan T-16a). A decimal-string port of the web store's rules
// (src/modules/finance/services/financeValidation.ts, plan T-02) with the same messages, so the browser and the server
// refuse the same vouchers for the same reasons. Pure functions: the API feeds them database state.

/** Every voucher type the ledger knows (the same list as the web app). */
export const JOURNAL_TYPES = ['GENERAL', 'AP_INVOICE', 'AR_INVOICE', 'PAYMENT', 'RECEIPT', 'DEPRECIATION', 'ACCRUAL', 'FX_REVALUATION', 'YEAR_END', 'GOODS_RECEIPT', 'BANK_TRANSFER', 'BANK_ENTRY', 'PETTY_CASH'] as const;
export type JournalType = (typeof JOURNAL_TYPES)[number];

/**
 * The voucher types a person can choose on the manual journal form; the others are created by system postings. AP_INVOICE is
 * not one of them since T-17a (default D-50): supplier invoices post from the AP sub-ledger only. AR_INVOICE is not one of them
 * since T-18a (default D-95): customer invoices post from the AR sub-ledger only.
 */
export const MANUAL_JOURNAL_TYPES = ['GENERAL', 'ACCRUAL', 'FX_REVALUATION'] as const satisfies readonly JournalType[];

/** Sub-ledger control accounts (plan T-17a, default D-50): posted only by the sub-ledger's own voucher types or by a reversal. */
export const CONTROL_KINDS = ['AP', 'GRIR', 'AR', 'BANK'] as const;
export type ControlKind = (typeof CONTROL_KINDS)[number];
export const CONTROL_VOUCHER_TYPES: Record<ControlKind, readonly JournalType[]> = {
  AP: ['AP_INVOICE', 'PAYMENT'],
  GRIR: ['GOODS_RECEIPT', 'AP_INVOICE'],
  AR: ['AR_INVOICE', 'RECEIPT'],
  // T-19a (D-129): a bank account's GL account takes only supplier payments and customer receipts; T-19d (D-159, D-160) adds
  // transfers between own accounts and bank entries (charges, interest, other receipts).
  BANK: ['PAYMENT', 'RECEIPT', 'BANK_TRANSFER', 'BANK_ENTRY', 'PETTY_CASH']
};

export const JOURNAL_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'POSTED', 'REJECTED', 'CANCELLED'] as const;
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];
/** Statuses a journal may be posted from. POSTED is final; REJECTED and CANCELLED never post. */
export const POSTABLE_JOURNAL_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED'] as const satisfies readonly JournalStatus[];

export interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  /** Codes of direct sub-accounts. An account with sub-accounts is a header or control account and is never posted to. */
  childCodes: readonly string[];
  /** The currency the account is kept in; null or absent means the base currency. */
  currency?: string | null;
  /** Set on a sub-ledger control account (AP control, GR/IR clearing). */
  controlKind?: ControlKind | null;
}

export interface JournalLineInput {
  accountCode: string;
  /** Decimal strings in the line currency, for example "1250.500". One of the two is zero. */
  debit: string;
  credit: string;
  /** Defaults to the base currency. */
  currency?: string;
  description?: string;
  /** Optional dimensions (plan T-16e/T-16h), resolved by the API: cost centre, profit centre and intercompany counterparty codes. */
  costCenter?: string;
  profitCenter?: string;
  counterparty?: string;
  /** A fixed rate for a foreign-currency line (a reversal keeps the original rate); otherwise the rate in force is used. */
  rate?: string;
  /**
   * The line's amount in the base currency, for a foreign-currency line whose base value is not its amount at one rate (T-19i, D-211:
   * the carrying amount of a settled open item). Used as given, in the base currency's decimals; `rate` is then only informative.
   */
  baseAmount?: string;
}

export interface PreparedLine {
  lineNo: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  currency: string;
  /** Base units per one unit of the line currency ("1" for base-currency lines). */
  rate: string;
  debit: string;
  credit: string;
  baseDebit: string;
  baseCredit: string;
  description: string;
  costCenter?: string;
  profitCenter?: string;
  counterparty?: string;
}

export interface JournalContext {
  baseCurrency: string;
  /** Decimal places of each supported currency (minor units). */
  currencyScale: (code: string) => number | undefined;
  accounts: readonly LedgerAccount[];
  /**
   * The exchange rate in force for a foreign currency (base units per unit) on the posting date. Without it, only base-currency
   * lines are accepted.
   */
  rateFor?: (currency: string) => string | undefined;
}

export type JournalCheck = { ok: true; lines: PreparedLine[]; totalDebit: string; totalCredit: string } | { ok: false; errors: string[] };

/**
 * Validates journal lines and returns the normalised lines that are safe to store.
 *
 * Always checked (drafts too): amounts are decimals, never negative, one-sided per line, with no more decimals than the
 * currency allows; accounts exist, are active and are not header or control accounts; the line is in the base currency.
 * Checked when `post` is true: at least two lines with amounts; debits equal credits in the base currency, exactly.
 * Blank lines (both sides zero) are dropped. Base amounts and totals are computed here, never taken from the caller.
 */
export function prepareJournalLines(input: readonly JournalLineInput[], ctx: JournalContext, options: { post: boolean; voucherType?: JournalType; reversal?: boolean; system?: boolean }): JournalCheck {
  const errors: string[] = [];
  const base = ctx.baseCurrency;
  const baseScale = ctx.currencyScale(base) ?? 3;
  const byCode = new Map(ctx.accounts.map(a => [a.code, a]));
  const lines: PreparedLine[] = [];

  input.forEach((line, index) => {
    const where = `Line ${index + 1}`;
    if (!isDecimal(line.debit) || !isDecimal(line.credit)) {
      errors.push(`${where}: amounts must be numbers`);
      return;
    }
    let valid = true;
    const debitIn = trimZeros(line.debit);
    const creditIn = trimZeros(line.credit);
    const isNegative = (v: string) => compareDecimal(v, '0', decimalPlaces(v)) < 0;
    if (isNegative(debitIn) || isNegative(creditIn)) {
      errors.push(`${where}: negative amounts are not allowed; enter the amount on the opposite side (or reverse the voucher)`);
      valid = false;
    }
    const debitZero = isZeroDecimal(debitIn, decimalPlaces(debitIn));
    const creditZero = isZeroDecimal(creditIn, decimalPlaces(creditIn));
    if (!debitZero && !creditZero) {
      errors.push(`${where}: a line is either a debit or a credit, not both`);
      valid = false;
    }

    const account = byCode.get(line.accountCode);
    if (!account) {
      errors.push(`${where}: account ${line.accountCode || '(none)'} does not exist`);
      valid = false;
    } else {
      if (!account.isActive) {
        errors.push(`${where}: account ${account.code} ${account.name} is inactive`);
        valid = false;
      }
      if (account.childCodes.length > 0) {
        errors.push(`${where}: account ${account.code} ${account.name} is a header/control account; post to a sub-account (${account.childCodes.join(', ')})`);
        valid = false;
      }
      const kind = account.controlKind;
      // T-17f (D-83), T-18h (D-128): the system revaluation adjusts an AP or AR control account kept in a foreign currency, in the
      // base currency only.
      const accountForeign = !!account.currency && account.currency.trim().toUpperCase() !== base;
      const systemRevaluation = (kind === 'AP' || kind === 'AR') && options.system === true && options.voucherType === 'FX_REVALUATION' && accountForeign && (line.currency ?? base).toUpperCase() === base;
      if (kind && !options.reversal && !systemRevaluation && !(options.voucherType && CONTROL_VOUCHER_TYPES[kind].includes(options.voucherType))) {
        const by = kind === 'AP' ? 'supplier invoices and payments' : kind === 'AR' ? 'customer invoices and receipts' : kind === 'BANK' ? 'supplier payments and customer receipts' : 'goods receipts and supplier invoices';
        errors.push(`${where}: account ${account.code} ${account.name} is a sub-ledger control account; it is posted only from ${by}`);
        valid = false;
      }
    }

    const currency = (line.currency ?? base).toUpperCase();
    const scale = ctx.currencyScale(currency);
    if (scale === undefined) {
      errors.push(`${where}: currency ${currency} is not supported`);
      return;
    }
    let rate = '1';
    if (currency !== base) {
      const found = line.rate ?? ctx.rateFor?.(currency);
      if (!ctx.rateFor && line.rate === undefined) {
        errors.push(`${where}: only ${base} lines can be posted for now; foreign-currency lines need exchange rates, which are not set up yet`);
        valid = false;
      } else if (!found || !isValidRate(found)) {
        errors.push(`${where}: no ${currency} exchange rate is set on or before the posting date`);
        valid = false;
      } else rate = found;
    }
    // An account kept in a foreign currency takes only lines in that currency; revaluation adjusts it in the base currency.
    const accountCurrency = account?.currency?.trim().toUpperCase();
    if (account && accountCurrency && accountCurrency !== base && currency !== accountCurrency && !(options.voucherType === 'FX_REVALUATION' && currency === base)) {
      errors.push(`${where}: account ${account.code} ${account.name} is kept in ${accountCurrency}; enter the line in ${accountCurrency}`);
      valid = false;
    }
    // Entered amounts with excess digits are refused, not rounded; only converted base amounts are rounded (default D-33).
    if (decimalPlaces(debitIn) > scale || decimalPlaces(creditIn) > scale) {
      errors.push(`${where}: ${currency} amounts have at most ${scale} decimals`);
      valid = false;
    }
    if (!valid || !account) return;

    const debit = normalizeDecimal(debitIn, scale);
    const credit = normalizeDecimal(creditIn, scale);
    if (isZeroDecimal(debit, scale) && isZeroDecimal(credit, scale)) return; // a blank form row

    lines.push({
      lineNo: lines.length + 1,
      accountId: account.id,
      accountCode: account.code,
      accountName: account.name,
      currency,
      rate,
      debit,
      credit,
      baseDebit: currency === base ? normalizeDecimal(debit, baseScale) : line.baseAmount !== undefined && !debitZero ? normalizeDecimal(line.baseAmount, baseScale) : convertToBase(debit, rate, baseScale),
      baseCredit: currency === base ? normalizeDecimal(credit, baseScale) : line.baseAmount !== undefined && !creditZero ? normalizeDecimal(line.baseAmount, baseScale) : convertToBase(credit, rate, baseScale),
      description: (line.description ?? '').trim(),
      ...(line.costCenter ? { costCenter: line.costCenter } : {}),
      ...(line.profitCenter ? { profitCenter: line.profitCenter } : {}),
      ...(line.counterparty ? { counterparty: line.counterparty } : {})
    });
  });

  const totalDebit = sumDecimal(lines.map(l => l.baseDebit), baseScale);
  const totalCredit = sumDecimal(lines.map(l => l.baseCredit), baseScale);

  if (options.post && errors.length === 0) {
    if (lines.length < 2) errors.push('A voucher needs at least two lines with amounts');
    else if (toScaled(totalDebit, baseScale) !== toScaled(totalCredit, baseScale)) {
      const difference = subtractDecimal(totalDebit, totalCredit, baseScale).replace('-', '');
      errors.push(
        `The voucher is not balanced: debits ${formatDecimal(totalDebit, baseScale)} against credits ${formatDecimal(totalCredit, baseScale)} (difference ${formatDecimal(difference, baseScale)})`
      );
    }
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, lines, totalDebit, totalCredit };
}

/** "1.2500" -> "1.25": trailing zeros beyond the currency's decimals are harmless and are dropped before normalising. */
function trimZeros(value: string): string {
  if (!value.includes('.')) return value;
  const trimmed = value.replace(/0+$/, '').replace(/\.$/, '');
  return trimmed === '' || trimmed === '-' ? '0' : trimmed;
}

export interface PostingPeriod {
  id: string;
  /** For messages, for example "2026-07". */
  code: string;
  startsOn: string;
  endsOn: string;
  status: 'OPEN' | 'CLOSED' | 'LOCKED';
}

/** Why `postingDate` cannot be posted to `period` (the period that contains the date, if any); empty when it can. */
export function checkPostingPeriod(postingDate: string, period: PostingPeriod | undefined): string[] {
  if (!period) return [`No fiscal period is defined for posting date ${postingDate}`];
  if (postingDate < period.startsOn || postingDate > period.endsOn) {
    return [`Posting date ${postingDate} is outside period ${period.code} (${period.startsOn} to ${period.endsOn})`];
  }
  if (period.status !== 'OPEN') {
    return [`Period ${period.code} is ${period.status === 'LOCKED' ? 'locked' : 'closed'} in the general ledger; post to an open period`];
  }
  return [];
}

/** The period new postings go to: the earliest open one. */
export const currentPostingPeriod = <P extends PostingPeriod>(periods: readonly P[]): P | undefined =>
  [...periods].filter(p => p.status === 'OPEN').sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0];

/** `today` if it falls inside the period, otherwise the nearest day of the period. */
export const postingDateFor = (period: PostingPeriod, today: string): string =>
  today < period.startsOn ? period.startsOn : today > period.endsOn ? period.endsOn : today;

/** A reversal swaps every line's debit and credit; the original is never edited. */
export function reversalLines(lines: readonly PreparedLine[]): JournalLineInput[] {
  return lines.map(l => ({
    accountCode: l.accountCode,
    debit: l.credit,
    credit: l.debit,
    currency: l.currency,
    rate: l.rate,
    // A foreign line keeps its base value in the reversal, which is not always its amount at its rate (T-19i); ignored for base lines.
    baseAmount: isZeroDecimal(l.baseDebit, decimalPlaces(l.baseDebit)) ? l.baseCredit : l.baseDebit,
    description: `Reversal: ${l.description}`.trim(),
    ...(l.costCenter ? { costCenter: l.costCenter } : {}),
    ...(l.profitCenter ? { profitCenter: l.profitCenter } : {}),
    ...(l.counterparty ? { counterparty: l.counterparty } : {})
  }));
}
