import { addDecimal, compareDecimal, normalizeDecimal, subtractDecimal, sumDecimal } from './decimal.ts';
import type { JournalLineInput } from './journal.ts';
import { percentOf } from './p2p.ts';

// Transfers between own accounts, bank charges and interest, other receipts and the cash position (plan T-19d, ADR 0008 section 23,
// defaults D-158 to D-167). Pure functions: the API service and the database guards apply the same rules.

export const BANK_TRANSFER_RULE = 'TR-XFER-1';
export const BANK_CHARGE_RULE = 'TR-CHG-1';
export const BANK_INTEREST_RULE = 'TR-INT-1';
export const OTHER_RECEIPT_RULE = 'TR-ORC-1';

/** The approval type of a transfer between own accounts; decided only through the transfer routes, never /v1/approvals. */
export const TRANSFER_APPROVAL_TYPE = 'bank_transfer';

export const BANK_ACCOUNT_KINDS = ['BANK', 'CASH'] as const;
export type BankAccountKind = (typeof BANK_ACCOUNT_KINDS)[number];

export const BANK_ENTRY_KINDS = ['CHARGE', 'INTEREST', 'OTHER_RECEIPT'] as const;
export type BankEntryKind = (typeof BANK_ENTRY_KINDS)[number];

/** Does money leave (-1) or come into (+1) the bank account with an entry of this kind? */
export const entryDirection = (kind: BankEntryKind): 1 | -1 => (kind === 'CHARGE' ? -1 : 1);

// ---------- transfers (D-159) ----------

export interface TransferAccount {
  id: string;
  code: string;
  kind: BankAccountKind;
  currency: string;
  status: 'ACTIVE' | 'CLOSED';
  companyId: string;
}

/** Why a transfer between two of the company's accounts cannot be entered (D-159, D-167), or an empty list. */
export function transferErrors(from: TransferAccount, to: TransferAccount, amount: string, baseCurrency: string, scale: number): string[] {
  const errors: string[] = [];
  if (from.id === to.id) errors.push('A transfer goes between two different accounts');
  if (from.companyId !== to.companyId) errors.push('Both accounts must belong to the same company');
  for (const a of [from, to]) {
    if (a.status !== 'ACTIVE') errors.push(`Account ${a.code} is closed`);
    if (a.currency.trim() !== baseCurrency) errors.push(`Account ${a.code} is in ${a.currency.trim()}; transfers are in ${baseCurrency} only for now (default D-167)`);
  }
  if (compareDecimal(amount, '0', scale) <= 0) errors.push('The amount of a transfer must be positive');
  return errors;
}

/** Transfer between own accounts (rule TR-XFER-1): Dr the destination's GL account, Cr the source's, the same amount. */
export function transferPostingLines(input: { fromAccountCode: string; toAccountCode: string; amount: string; reference: string; from: string; to: string }, scale: number): JournalLineInput[] {
  if (compareDecimal(input.amount, '0', scale) <= 0) throw new Error('A transfer must have a positive amount');
  const description = `Transfer ${input.reference} from ${input.from} to ${input.to}`;
  return [
    { accountCode: input.toAccountCode, debit: normalizeDecimal(input.amount, scale), credit: '0', description },
    { accountCode: input.fromAccountCode, debit: '0', credit: normalizeDecimal(input.amount, scale), description }
  ];
}

// ---------- bank entries (D-160 to D-162) ----------

export interface EntryLineInput {
  /** The credit account of an other receipt; ignored for charges and interest, which use the treasury settings (D-158). */
  accountCode?: string;
  description: string;
  net: string;
  /** VAT rate of the line's tax code, in percent; "0" or absent for no VAT. */
  vatRate?: string;
}

export interface EntryLineAmounts {
  net: string;
  vat: string;
  gross: string;
}

/** Net, VAT on the net (rounded half-up, as purchase lines, D-48) and gross of each line, and the entry total. */
export function entryAmounts(lines: readonly EntryLineInput[], scale: number): { lines: EntryLineAmounts[]; net: string; vat: string; total: string } {
  const out = lines.map(l => {
    const net = normalizeDecimal(l.net, scale);
    const vat = l.vatRate ? percentOf(net, l.vatRate, scale) : normalizeDecimal('0', scale);
    return { net, vat, gross: addDecimal(net, vat, scale) };
  });
  return { lines: out, net: sumDecimal(out.map(l => l.net), scale), vat: sumDecimal(out.map(l => l.vat), scale), total: sumDecimal(out.map(l => l.gross), scale) };
}

/**
 * Why a bank entry cannot be entered (D-160 to D-162): at least one line, every net positive, interest without VAT, other receipts
 * crediting a named account, and, when the entry is made from a statement line, the line's direction and amount (a charge from a
 * debit line, interest and other receipts from a credit line; the entry's total equal to the line's amount).
 */
export function bankEntryErrors(kind: BankEntryKind, lines: readonly EntryLineInput[], scale: number, statementLineAmount?: string): string[] {
  const errors: string[] = [];
  if (!lines.length) errors.push('Give at least one line');
  lines.forEach((l, i) => {
    const where = `Line ${i + 1}`;
    if (compareDecimal(l.net, '0', scale) <= 0) errors.push(`${where}: the amount must be positive`);
    if (!l.description.trim()) errors.push(`${where}: give a description`);
    if (kind === 'INTEREST' && l.vatRate && compareDecimal(l.vatRate, '0', 4) !== 0) errors.push(`${where}: interest carries no VAT (default D-160)`);
    if (kind === 'OTHER_RECEIPT' && !l.accountCode?.trim()) errors.push(`${where}: choose the account the receipt is credited to`);
  });
  if (statementLineAmount !== undefined && !errors.length) {
    const sign = compareDecimal(statementLineAmount, '0', scale);
    if (sign === 0) errors.push('The statement line has no amount');
    else if (sign !== entryDirection(kind)) errors.push(kind === 'CHARGE' ? 'A charge is booked from a debit line of the statement' : 'Interest and other receipts are booked from a credit line of the statement');
    else {
      const total = entryAmounts(lines, scale).total;
      const expected = sign < 0 ? subtractDecimal('0', statementLineAmount, scale) : normalizeDecimal(statementLineAmount, scale);
      if (compareDecimal(total, expected, scale) !== 0) errors.push(`The entry comes to ${total} but the statement line is for ${expected}; amounts and VAT must add up to the line`);
    }
  }
  return errors;
}

export interface EntryPostingLine {
  /** The account debited (charges) or credited (interest, other receipts) for the line's net. */
  accountCode: string;
  description: string;
  net: string;
  vat: string;
  /** Input VAT (charges) or output VAT (other receipts) account of the line's tax code; required when VAT is not zero. */
  vatAccountCode?: string | null | undefined;
}

/**
 * The journal of a bank entry: a charge (rule TR-CHG-1) debits each line's net to the charges account and its VAT to input VAT and
 * credits the bank with the total; interest (TR-INT-1) and other receipts (TR-ORC-1) debit the bank with the total and credit each
 * line's net and its output VAT.
 */
export function bankEntryPostingLines(kind: BankEntryKind, input: { bankAccountCode: string; lines: readonly EntryPostingLine[]; reference: string }, scale: number): JournalLineInput[] {
  const out: JournalLineInput[] = [];
  const charge = kind === 'CHARGE';
  for (const l of input.lines) {
    const description = `${l.description}, ${input.reference}`;
    out.push(charge ? { accountCode: l.accountCode, debit: l.net, credit: '0', description } : { accountCode: l.accountCode, debit: '0', credit: l.net, description });
    if (compareDecimal(l.vat, '0', scale) !== 0) {
      if (!l.vatAccountCode) throw new Error('A line with VAT needs the VAT account of its tax code');
      const vatDescription = `${charge ? 'Input' : 'Output'} VAT, ${input.reference}`;
      out.push(charge ? { accountCode: l.vatAccountCode, debit: l.vat, credit: '0', description: vatDescription } : { accountCode: l.vatAccountCode, debit: '0', credit: l.vat, description: vatDescription });
    }
  }
  const total = sumDecimal(input.lines.map(l => addDecimal(l.net, l.vat, scale)), scale);
  const bankDescription = `${kind === 'CHARGE' ? 'Bank charge' : kind === 'INTEREST' ? 'Interest' : 'Receipt'} ${input.reference}`;
  out.push(charge ? { accountCode: input.bankAccountCode, debit: '0', credit: total, description: bankDescription } : { accountCode: input.bankAccountCode, debit: total, credit: '0', description: bankDescription });
  return out;
}

// ---------- cash position (D-165) ----------

export interface PositionAccount {
  code: string;
  kind: BankAccountKind;
  bookBalance: string;
  /** Approved supplier payments and transfers out, not yet released. */
  pendingOut: string;
  /** Approved transfers in, not yet released. */
  pendingIn: string;
}

/** Totals of the cash position: book balances, what is approved but not released, and what remains once it is. */
export function positionTotals(accounts: readonly PositionAccount[], scale: number) {
  const book = sumDecimal(accounts.map(a => a.bookBalance), scale);
  const out = sumDecimal(accounts.map(a => a.pendingOut), scale);
  const into = sumDecimal(accounts.map(a => a.pendingIn), scale);
  return {
    bank: sumDecimal(accounts.filter(a => a.kind === 'BANK').map(a => a.bookBalance), scale),
    cash: sumDecimal(accounts.filter(a => a.kind === 'CASH').map(a => a.bookBalance), scale),
    book,
    pendingOut: out,
    afterPending: subtractDecimal(addDecimal(book, into, scale), out, scale)
  };
}
