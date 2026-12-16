import { addDecimal, compareDecimal, normalizeDecimal, subtractDecimal, sumDecimal } from './decimal.ts';
import { entryAmounts, type EntryLineInput } from './bankEntries.ts';
import type { JournalLineInput } from './journal.ts';

// Petty cash funds, vouchers, replenishment and counts (plan T-19e, ADR 0008 section 25, defaults D-168 to D-177). Pure functions:
// the API service and the database guards apply the same rules. Replenishment is a T-19d transfer (rule TR-XFER-1).

export const PETTY_CASH_VOUCHER_RULE = 'TR-PC-1';
export const PETTY_CASH_COUNT_RULE = 'TR-PC-3';

/** Tax treatments a voucher line may use (D-171): a reverse charge needs a supplier invoice, so it is refused. */
export const PETTY_CASH_TAX_TREATMENTS = ['STANDARD', 'ZERO_RATED', 'EXEMPT', 'OUT_OF_SCOPE'] as const;

export interface VoucherLineInput extends EntryLineInput {
  /** The treatment of the line's tax code; a line needs one (D-171). */
  taxTreatment?: string | null;
}

export interface VoucherContext {
  voucherLimit: string;
  /** Cash the fund holds that is not already spoken for: its GL balance less vouchers submitted and not yet posted (D-169). */
  cashAvailable: string;
  voucherDate: string;
  today: string;
}

/** Why a voucher cannot be entered or submitted (D-169 to D-171), or an empty list. */
export function voucherErrors(lines: readonly VoucherLineInput[], ctx: VoucherContext, scale: number): string[] {
  const errors: string[] = [];
  if (!lines.length) errors.push('Give at least one line');
  if (ctx.voucherDate > ctx.today) errors.push('A voucher is not dated in the future');
  lines.forEach((l, i) => {
    const where = `Line ${i + 1}`;
    if (compareDecimal(l.net, '0', scale) <= 0) errors.push(`${where}: the amount must be positive`);
    if (!l.description.trim()) errors.push(`${where}: give a description`);
    if (!l.taxTreatment) errors.push(`${where}: choose the tax code (default D-171)`);
    else if (!(PETTY_CASH_TAX_TREATMENTS as readonly string[]).includes(l.taxTreatment)) errors.push(`${where}: a reverse-charge tax code needs a supplier invoice; it is not used on a petty cash voucher (default D-171)`);
  });
  if (errors.length) return errors;
  const total = entryAmounts(lines, scale).total;
  if (compareDecimal(total, ctx.voucherLimit, scale) > 0) errors.push(`The voucher comes to ${total}, above the fund's limit of ${normalizeDecimal(ctx.voucherLimit, scale)} per voucher (default D-169)`);
  if (compareDecimal(total, ctx.cashAvailable, scale) > 0) errors.push(`The voucher comes to ${total} but the fund holds only ${normalizeDecimal(ctx.cashAvailable, scale)} not already spoken for (default D-169)`);
  return errors;
}

export interface VoucherPostingLine {
  accountCode: string;
  description: string;
  net: string;
  vat: string;
  /** Input VAT account of the line's tax code; required when VAT is not zero. */
  vatAccountCode?: string | null | undefined;
  costCenter?: string | null | undefined;
}

/** A petty cash voucher (rule TR-PC-1): Dr each line's net and its input VAT, Cr the fund's GL account with the total. */
export function voucherPostingLines(input: { fundAccountCode: string; reference: string; payee: string; lines: readonly VoucherPostingLine[] }, scale: number): JournalLineInput[] {
  if (!input.lines.length) throw new Error('A voucher has at least one line');
  const out: JournalLineInput[] = [];
  for (const l of input.lines) {
    out.push({ accountCode: l.accountCode, debit: normalizeDecimal(l.net, scale), credit: '0', description: `${l.description}, ${input.reference}`, ...(l.costCenter ? { costCenter: l.costCenter } : {}) });
    if (compareDecimal(l.vat, '0', scale) !== 0) {
      if (!l.vatAccountCode) throw new Error('A line with VAT needs the input VAT account of its tax code');
      out.push({ accountCode: l.vatAccountCode, debit: normalizeDecimal(l.vat, scale), credit: '0', description: `Input VAT, ${input.reference}` });
    }
  }
  const total = sumDecimal(input.lines.map(l => addDecimal(l.net, l.vat, scale)), scale);
  out.push({ accountCode: input.fundAccountCode, debit: '0', credit: total, description: `Petty cash ${input.reference}${input.payee ? `, ${input.payee}` : ''}` });
  return out;
}

/** What a count should find (D-173): the fund's GL balance less vouchers submitted and not yet posted; and the difference. */
export function countResult(counted: string, glBalance: string, submittedVouchers: string, scale: number) {
  const expected = subtractDecimal(glBalance, submittedVouchers, scale);
  return { expected, difference: subtractDecimal(normalizeDecimal(counted, scale), expected, scale) };
}

/**
 * A count difference (rule TR-PC-3): cash short (negative difference) is Dr the difference account, Cr the fund; cash over is Dr the
 * fund, Cr the difference account.
 */
export function countDifferencePostingLines(input: { fundAccountCode: string; differenceAccountCode: string; difference: string; reference: string }, scale: number): JournalLineInput[] {
  const sign = compareDecimal(input.difference, '0', scale);
  if (sign === 0) throw new Error('A count without a difference posts nothing');
  const amount = sign < 0 ? subtractDecimal('0', input.difference, scale) : normalizeDecimal(input.difference, scale);
  const description = `Petty cash count ${sign < 0 ? 'short' : 'over'}, ${input.reference}`;
  return sign < 0
    ? [
        { accountCode: input.differenceAccountCode, debit: amount, credit: '0', description },
        { accountCode: input.fundAccountCode, debit: '0', credit: amount, description }
      ]
    : [
        { accountCode: input.fundAccountCode, debit: amount, credit: '0', description },
        { accountCode: input.differenceAccountCode, debit: '0', credit: amount, description }
      ];
}

/** Why a fund cannot be closed (D-175), or an empty list. */
export function fundCloseBlockers(input: { openVouchers: number; openReplenishment: boolean; glBalance: string }, scale: number): string[] {
  const errors: string[] = [];
  if (input.openVouchers) errors.push(`${input.openVouchers} voucher(s) are not posted or cancelled yet`);
  if (input.openReplenishment) errors.push('A replenishment is still open; release or cancel it first');
  if (compareDecimal(input.glBalance, '0', scale) !== 0) errors.push(`The fund still holds ${normalizeDecimal(input.glBalance, scale)}; return the cash to a bank account by a transfer first`);
  return errors;
}
