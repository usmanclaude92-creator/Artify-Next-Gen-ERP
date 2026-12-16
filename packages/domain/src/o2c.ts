import { addDecimal, compareDecimal, normalizeDecimal, subtractDecimal, sumDecimal } from './decimal.ts';
import { AGING_BUCKETS, agingBucket, daysPastDue, type BucketAmounts } from './payables.ts';
import type { JournalLineInput } from './journal.ts';
import { convertToBase } from './fx.ts';
import { multiplyAndRound, percentOf } from './p2p.ts';

// Order-to-cash rules (plan T-18a, docs/adr/0007-t18-order-to-cash-plan.md, defaults D-89 to D-99). Pure functions: the API feeds
// them database state, so the same rules hold whoever calls the API.

// ---------- who may do what (default D-94) ----------

export const O2C_ACTIONS = ['view', 'customer.manage', 'credit.manage', 'quote.create', 'quote.approve', 'so.create', 'so.release', 'credit.release', 'delivery.post', 'invoice.enter', 'invoice.post', 'receipt.enter', 'receipt.post', 'credit_note.enter', 'credit_note.post', 'dunning.run', 'reverse', 'crm.manage', 'crm.supervise'] as const;
export type O2CAction = (typeof O2C_ACTIONS)[number];

/**
 * Order-to-cash actions per role, kept apart from the global permission catalogue and from P2P_ROLE_ACTIONS, so a sales role gains
 * nothing in purchasing or the ledger. Releasing a credit hold also needs APPROVE and a limit covering the order (`decideApproval`).
 */
export const O2C_ROLE_ACTIONS: Record<string, readonly O2CAction[]> = {
  admin: O2C_ACTIONS,
  cfo: O2C_ACTIONS,
  ceo: ['view'],
  coo: ['view'],
  finance_manager: ['view', 'customer.manage', 'quote.approve', 'credit.manage', 'credit.release', 'invoice.enter', 'invoice.post', 'receipt.enter', 'receipt.post', 'credit_note.enter', 'credit_note.post', 'dunning.run', 'reverse'],
  sales_manager: ['view', 'customer.manage', 'quote.create', 'quote.approve', 'so.create', 'so.release', 'crm.manage', 'crm.supervise'],
  sales_rep: ['view', 'quote.create', 'so.create', 'so.release', 'crm.manage'],
  credit_controller: ['view', 'credit.manage', 'credit.release', 'dunning.run'],
  dispatcher: ['view', 'delivery.post'],
  ar_clerk: ['view', 'invoice.enter', 'invoice.post', 'receipt.enter', 'receipt.post', 'credit_note.enter', 'credit_note.post', 'dunning.run'],
  auditor: ['view']
};

export const canO2C = (roles: readonly string[], action: O2CAction): boolean => roles.some(r => O2C_ROLE_ACTIONS[r]?.includes(action));

// ---------- amounts (default D-97: free-text lines, line discount percent, rounding per line) ----------

export interface SalesLineInput {
  quantity: string;
  unitPrice: string;
  /** Line discount in percent, 0 to 100. */
  discountPercent: string;
  /** The tax code's rate, in percent. */
  vatRate: string;
}

/**
 * Amounts of a sales line, each rounded half-up to the currency's decimals: list = quantity × unit price, discount = its percent
 * of list, net = list − discount, VAT = rate % of net, gross = net + VAT.
 */
export function salesLineAmounts(line: SalesLineInput, scale: number): { list: string; discount: string; net: string; vat: string; gross: string } {
  const list = multiplyAndRound(line.quantity, line.unitPrice, scale);
  const discount = percentOf(list, line.discountPercent, scale);
  const net = subtractDecimal(list, discount, scale);
  const vat = percentOf(net, line.vatRate, scale);
  return { list, discount, net, vat, gross: addDecimal(net, vat, scale) };
}

// ---------- quotations (plan T-18e, defaults D-111 to D-115) ----------

/** Longest validity a quotation may carry, in days after its date (default D-111). */
export const QUOTATION_MAX_VALIDITY_DAYS = 90;
/** Validity used when none is given (default D-111). */
export const QUOTATION_DEFAULT_VALIDITY_DAYS = 30;

const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/** Problems with a quotation's validity: it ends on or after the quotation date and at most QUOTATION_MAX_VALIDITY_DAYS later. */
export function quotationValidityErrors(quoteDate: string, validUntil: string): string[] {
  const days = dayNumber(validUntil) - dayNumber(quoteDate);
  if (Number.isNaN(days)) return ['The quotation date and validity must be dates'];
  if (days < 0) return ['A quotation cannot expire before its own date'];
  if (days > QUOTATION_MAX_VALIDITY_DAYS) return [`A quotation is valid for at most ${QUOTATION_MAX_VALIDITY_DAYS} days (default D-111)`];
  return [];
}

/** A quotation has expired once `asOf` is after its last valid day. */
export const quotationExpired = (validUntil: string, asOf: string): boolean => dayNumber(asOf) > dayNumber(validUntil);

/** The largest line discount of a quotation, shown on its approval request (default D-112). */
export function maxDiscountPercent(lines: readonly { discountPercent: string }[]): string {
  return lines.reduce((max, l) => (compareDecimal(l.discountPercent, max, 4) > 0 ? normalizeDecimal(l.discountPercent, 4) : max), '0.0000');
}

// ---------- dunning (plan T-18f, defaults D-116 to D-118) ----------

/** Past this many days overdue a customer reaches the last dunning level and new orders go on credit hold (D-116, D-118). */
export const DUNNING_HOLD_DAYS = 60;

/** Dunning level for the days the oldest item is overdue: 0 not overdue, 1 for 1-30, 2 for 31-60, 3 above 60 (default D-116). */
export function dunningLevel(daysOverdue: number): 0 | 1 | 2 | 3 {
  if (daysOverdue <= 0) return 0;
  if (daysOverdue <= 30) return 1;
  if (daysOverdue <= DUNNING_HOLD_DAYS) return 2;
  return 3;
}

export interface DunningItem {
  openItemId: string;
  customerId: string;
  customerName: string;
  invoiceNumber: string;
  dueDate: string;
  outstanding: string;
}

export interface DunningLetterDraft {
  customerId: string;
  customerName: string;
  level: 1 | 2 | 3;
  oldestDaysOverdue: number;
  overdueAmount: string;
  /** The customer's unapplied receipts and credit notes, shown on the letter (they are not set off automatically). */
  unappliedCredit: string;
  items: (DunningItem & { daysOverdue: number })[];
}

/**
 * The letters of a dunning run on `asOf` (D-116, D-117): one per customer with an outstanding item past due, at the level of the
 * oldest such item, listing every overdue item oldest first. Items not yet due are left out. Nothing is stored here.
 */
export function dunningLetters(items: readonly DunningItem[], unapplied: readonly { customerId: string; amount: string }[], asOf: string, scale: number): DunningLetterDraft[] {
  const overdue = items
    .filter(i => compareDecimal(i.outstanding, '0', scale) > 0)
    .map(i => ({ ...i, daysOverdue: daysPastDue(i.dueDate, asOf) }))
    .filter(i => i.daysOverdue > 0);
  const byCustomer = new Map<string, typeof overdue>();
  for (const i of overdue) byCustomer.set(i.customerId, [...(byCustomer.get(i.customerId) ?? []), i]);
  return [...byCustomer.values()]
    .map(list => {
      const sorted = [...list].sort((a, b) => b.daysOverdue - a.daysOverdue || a.invoiceNumber.localeCompare(b.invoiceNumber));
      const oldest = sorted[0]!.daysOverdue;
      return {
        customerId: sorted[0]!.customerId,
        customerName: sorted[0]!.customerName,
        level: dunningLevel(oldest) as 1 | 2 | 3,
        oldestDaysOverdue: oldest,
        overdueAmount: sumDecimal(sorted.map(i => i.outstanding), scale),
        unappliedCredit: sumDecimal(unapplied.filter(u => u.customerId === sorted[0]!.customerId).map(u => u.amount), scale),
        items: sorted
      };
    })
    .sort((a, b) => b.level - a.level || a.customerName.localeCompare(b.customerName));
}

// ---------- customer statement (plan T-18f, default D-119) ----------

export interface StatementMovement {
  date: string;
  kind: 'INVOICE' | 'RECEIPT' | 'CREDIT_NOTE' | 'INVOICE_REVERSAL' | 'RECEIPT_REVERSAL' | 'CREDIT_NOTE_REVERSAL';
  reference: string;
  /** Raises what the customer owes (invoices, reversed receipts and credit notes). */
  debit: string;
  /** Lowers it (receipts, credit notes, reversed invoices). */
  credit: string;
}

/** A customer statement from `from` to `to`: the balance before, the movements in date order with a running balance, the balance after. */
export function customerStatement(movements: readonly StatementMovement[], from: string, to: string, scale: number) {
  const net = (list: readonly StatementMovement[]) => subtractDecimal(sumDecimal(list.map(m => m.debit), scale), sumDecimal(list.map(m => m.credit), scale), scale);
  const opening = net(movements.filter(m => m.date < from));
  const inRange = movements.filter(m => m.date >= from && m.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
  let balance = opening;
  const lines = inRange.map(m => {
    balance = addDecimal(balance, subtractDecimal(m.debit, m.credit, scale), scale);
    return { ...m, debit: normalizeDecimal(m.debit, scale), credit: normalizeDecimal(m.credit, scale), balance };
  });
  return { from, to, openingBalance: opening, lines, totalDebit: sumDecimal(inRange.map(m => m.debit), scale), totalCredit: sumDecimal(inRange.map(m => m.credit), scale), closingBalance: balance };
}

// ---------- credit control (default D-91) ----------

export interface CreditCheckInput {
  /** The customer's credit limit in the base currency. */
  creditLimit: string;
  /** Open AR items of the customer, in base. */
  openItems: string;
  /** Uninvoiced gross (VAT included) of the customer's other approved and released orders. */
  otherOrders: string;
  /** Uninvoiced gross of the order being checked. */
  orderAmount: string;
  /** The customer is on a manual credit hold. */
  onHold: boolean;
  /** Days the customer's oldest outstanding item is past due (T-18f, D-118); over DUNNING_HOLD_DAYS the check fails. */
  oldestOverdueDays?: number;
}

export interface CreditCheck {
  exposure: string;
  available: string;
  withinLimit: boolean;
  reasons: string[];
}

/**
 * Exposure = open AR + uninvoiced approved and released orders + this order. Within the limit only when exposure does not exceed
 * the limit and the customer is not on a manual hold. Computed on every check, never stored.
 */
export function creditCheck(input: CreditCheckInput, scale: number): CreditCheck {
  const exposure = sumDecimal([input.openItems, input.otherOrders, input.orderAmount], scale);
  const available = subtractDecimal(input.creditLimit, exposure, scale);
  const reasons: string[] = [];
  if (input.onHold) reasons.push('The customer is on credit hold');
  if ((input.oldestOverdueDays ?? 0) > DUNNING_HOLD_DAYS) reasons.push(`An invoice is ${input.oldestOverdueDays} days overdue (more than ${DUNNING_HOLD_DAYS}, default D-118)`);
  if (compareDecimal(exposure, input.creditLimit, scale) > 0) reasons.push(`Exposure ${exposure} would exceed the credit limit ${addDecimal(input.creditLimit, '0', scale)} by ${subtractDecimal(exposure, input.creditLimit, scale)}`);
  return { exposure, available, withinLimit: reasons.length === 0, reasons };
}

// ---------- posting rules (T-26 posting layer) ----------

export const CUSTOMER_INVOICE_RULE = 'O2C-INV-1';

export interface CustomerInvoicePostingLine {
  /** The sales line's revenue account and its dimensions. */
  accountCode: string;
  net: string;
  description: string;
  costCenter?: string;
  profitCenter?: string;
}

const dims = (l: { costCenter?: string; profitCenter?: string }) => ({ ...(l.costCenter ? { costCenter: l.costCenter } : {}), ...(l.profitCenter ? { profitCenter: l.profitCenter } : {}) });

/**
 * Customer invoice (rule O2C-INV-1): Dr AR control for the gross, Cr revenue per line, Cr output VAT per output account of the
 * lines' tax codes. Zero lines are left out. Refused when the gross is not net plus VAT or there is nothing to post.
 */
export function customerInvoicePostingLines(
  input: { lines: readonly CustomerInvoicePostingLine[]; vat: readonly { accountCode: string; amount: string }[]; arAccountCode: string; gross: string; reference: string; customer: string },
  scale: number
): JournalLineInput[] {
  const net = sumDecimal(input.lines.map(l => l.net), scale);
  const vat = sumDecimal(input.vat.map(v => v.amount), scale);
  if (compareDecimal(addDecimal(net, vat, scale), input.gross, scale) !== 0) throw new Error(`Invoice gross ${input.gross} is not net ${net} plus VAT ${vat}`);
  if (compareDecimal(input.gross, '0', scale) <= 0) throw new Error('An invoice must have a positive gross amount');
  const out: JournalLineInput[] = [{ accountCode: input.arAccountCode, debit: input.gross, credit: '0', description: `Receivable from ${input.customer}, ${input.reference}` }];
  for (const l of input.lines) {
    if (compareDecimal(l.net, '0', scale) !== 0) out.push({ accountCode: l.accountCode, debit: '0', credit: l.net, description: l.description, ...dims(l) });
  }
  for (const v of input.vat) {
    if (compareDecimal(v.amount, '0', scale) !== 0) out.push({ accountCode: v.accountCode, debit: '0', credit: v.amount, description: `Output VAT, ${input.reference}` });
  }
  return out;
}

/**
 * Customer invoice in a foreign currency (T-18h, defaults D-124 to D-126): Dr the AR control account kept in the invoice currency for
 * the gross at the invoice rate; Cr revenue per line and output VAT per account, each converted to base at the same rate. What the
 * per-line conversion leaves over (rounding only) goes to the FX gain or loss account, so the voucher balances in the base currency.
 */
export function foreignCustomerInvoicePostingLines(
  input: { lines: readonly CustomerInvoicePostingLine[]; vat: readonly { accountCode: string; amount: string }[]; arAccountCode: string; fxAccountCode: string; gross: string; currency: string; rate: string; reference: string; customer: string },
  scale: number,
  baseScale: number
): JournalLineInput[] {
  const net = sumDecimal(input.lines.map(l => l.net), scale);
  const vat = sumDecimal(input.vat.map(v => v.amount), scale);
  if (compareDecimal(addDecimal(net, vat, scale), input.gross, scale) !== 0) throw new Error(`Invoice gross ${input.gross} is not net ${net} plus VAT ${vat}`);
  if (compareDecimal(input.gross, '0', scale) <= 0) throw new Error('An invoice must have a positive gross amount');
  const out: JournalLineInput[] = [{ accountCode: input.arAccountCode, debit: input.gross, credit: '0', currency: input.currency, rate: input.rate, description: `Receivable from ${input.customer}, ${input.reference}` }];
  const credits: string[] = [];
  for (const l of input.lines) {
    const amount = convertToBase(l.net, input.rate, baseScale);
    if (compareDecimal(amount, '0', baseScale) === 0) continue;
    out.push({ accountCode: l.accountCode, debit: '0', credit: amount, description: `${l.description} (${input.currency} ${l.net})`, ...dims(l) });
    credits.push(amount);
  }
  for (const v of input.vat) {
    const amount = convertToBase(v.amount, input.rate, baseScale);
    if (compareDecimal(amount, '0', baseScale) === 0) continue;
    out.push({ accountCode: v.accountCode, debit: '0', credit: amount, description: `Output VAT ${input.currency} ${v.amount}, ${input.reference}` });
    credits.push(amount);
  }
  const diff = subtractDecimal(convertToBase(input.gross, input.rate, baseScale), sumDecimal(credits, baseScale), baseScale);
  const sign = compareDecimal(diff, '0', baseScale);
  if (sign > 0) out.push({ accountCode: input.fxAccountCode, debit: '0', credit: diff, description: `Conversion rounding, ${input.reference}` });
  if (sign < 0) out.push({ accountCode: input.fxAccountCode, debit: subtractDecimal('0', diff, baseScale), credit: '0', description: `Conversion rounding, ${input.reference}` });
  return out;
}

export const CUSTOMER_CREDIT_NOTE_RULE = 'O2C-CRN-1';

/**
 * Customer credit note (rule O2C-CRN-1, T-18d): the mirror of the invoice it credits. Dr revenue per line, Dr output VAT per
 * output account, Cr AR control for the gross. Zero lines are left out.
 */
export function customerCreditNotePostingLines(
  input: { lines: readonly CustomerInvoicePostingLine[]; vat: readonly { accountCode: string; amount: string }[]; arAccountCode: string; gross: string; reference: string; customer: string },
  scale: number
): JournalLineInput[] {
  return customerInvoicePostingLines(input, scale).map(l => ({ ...l, debit: l.credit, credit: l.debit, description: l.accountCode === input.arAccountCode ? `Credit to ${input.customer}, ${input.reference}` : l.description }));
}

// ---------- customer receipts, allocation and AR aging (T-18c, defaults D-101 to D-105) ----------

export const CUSTOMER_RECEIPT_RULE = 'O2C-RCPT-1';

/**
 * Customer receipt (rule O2C-RCPT-1): Dr the bank or cash account that received the money, Cr AR control, for the whole amount.
 * Allocation to invoices happens inside the AR sub-ledger and posts nothing; an unallocated remainder stays a credit on the
 * customer's account (default D-102).
 */
export function customerReceiptPostingLines(
  input: { bankAccountCode: string; arAccountCode: string; amount: string; reference: string; customer: string },
  scale: number
): JournalLineInput[] {
  if (compareDecimal(input.amount, '0', scale) <= 0) throw new Error('A receipt must have a positive amount');
  return [
    { accountCode: input.bankAccountCode, debit: input.amount, credit: '0', description: `Receipt ${input.reference} from ${input.customer}` },
    { accountCode: input.arAccountCode, debit: '0', credit: input.amount, description: `Receipt ${input.reference} from ${input.customer}` }
  ];
}

/** An invoice's open balance as allocation sees it. */
export interface AllocatableItem {
  id: string;
  dueDate: string;
  documentDate: string;
  /** What is still to be received: the amount less what earlier allocations settled. */
  outstanding: string;
}

/**
 * Default D-103: the suggestion settles the oldest due date first (then the oldest document, then the id, so it is stable), never
 * more than an item's outstanding balance and never more than the amount available. What is left stays unallocated.
 */
export function allocateOldestFirst(items: readonly AllocatableItem[], available: string, scale: number): { itemId: string; amount: string }[] {
  let left = available;
  const out: { itemId: string; amount: string }[] = [];
  const ordered = [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.documentDate.localeCompare(b.documentDate) || a.id.localeCompare(b.id));
  for (const item of ordered) {
    if (compareDecimal(left, '0', scale) <= 0) break;
    if (compareDecimal(item.outstanding, '0', scale) <= 0) continue;
    const amount = compareDecimal(item.outstanding, left, scale) <= 0 ? normalizeDecimal(item.outstanding, scale) : left;
    out.push({ itemId: item.id, amount });
    left = subtractDecimal(left, amount, scale);
  }
  return out;
}

/** Checks a manual allocation: positive amounts, each within its item's outstanding balance, in total within what is available. */
export function allocationErrors(allocations: readonly { itemId: string; amount: string }[], items: readonly AllocatableItem[], available: string, scale: number): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const a of allocations) {
    const item = items.find(i => i.id === a.itemId);
    if (!item) {
      errors.push('An allocation names an item that is not an open invoice of this customer');
      continue;
    }
    if (seen.has(a.itemId)) errors.push('Allocate to each invoice once per request');
    seen.add(a.itemId);
    if (compareDecimal(a.amount, '0', scale) <= 0) errors.push('Allocated amounts must be positive');
    else if (compareDecimal(a.amount, item.outstanding, scale) > 0) errors.push(`An allocation of ${a.amount} exceeds the ${normalizeDecimal(item.outstanding, scale)} still open on the invoice`);
  }
  const total = sumDecimal(allocations.map(a => a.amount), scale);
  if (compareDecimal(total, available, scale) > 0) errors.push(`Allocations of ${total} exceed the ${normalizeDecimal(available, scale)} available on the receipt`);
  return errors;
}

/** One open AR item for aging: an invoice's outstanding balance. */
export interface ReceivableItem {
  customerId: string;
  customerName: string;
  dueDate: string;
  outstanding: string;
}

export interface ReceivablesAgingRow {
  customerId: string;
  customerName: string;
  buckets: BucketAmounts;
  /** Receipts not yet allocated: a credit shown apart from the buckets (default D-104). */
  unapplied: string;
  /** Buckets less unapplied cash: what the customer owes on balance. */
  net: string;
}

export interface ReceivablesAging {
  asOf: string;
  rows: ReceivablesAgingRow[];
  buckets: BucketAmounts;
  unapplied: string;
  net: string;
}

/** AR aging on `asOf` (default D-104, the AP buckets of D-85): by customer, with unapplied cash shown apart, never stored. */
export function ageReceivables(items: readonly ReceivableItem[], unapplied: readonly { customerId: string; customerName: string; amount: string }[], asOf: string, scale: number): ReceivablesAging {
  const customers = new Map<string, string>();
  for (const i of items) customers.set(i.customerId, i.customerName);
  for (const u of unapplied) customers.set(u.customerId, u.customerName);
  const bucketsOf = (list: readonly ReceivableItem[]) =>
    Object.fromEntries(AGING_BUCKETS.map(b => [b, sumDecimal(list.filter(i => agingBucket(daysPastDue(i.dueDate, asOf)) === b).map(i => i.outstanding), scale)])) as BucketAmounts;
  const rows = [...customers.entries()]
    .map(([customerId, customerName]) => {
      const buckets = bucketsOf(items.filter(i => i.customerId === customerId));
      const credit = sumDecimal(unapplied.filter(u => u.customerId === customerId).map(u => u.amount), scale);
      return { customerId, customerName, buckets, unapplied: credit, net: subtractDecimal(sumDecimal(Object.values(buckets), scale), credit, scale) };
    })
    .sort((a, b) => a.customerName.localeCompare(b.customerName));
  const buckets = bucketsOf(items);
  const credit = sumDecimal(unapplied.map(u => u.amount), scale);
  return { asOf, rows, buckets, unapplied: credit, net: subtractDecimal(sumDecimal(Object.values(buckets), scale), credit, scale) };
}
