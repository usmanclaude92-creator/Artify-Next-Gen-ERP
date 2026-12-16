import { addDecimal, compareDecimal, subtractDecimal, sumDecimal } from './decimal.ts';
import type { JournalLineInput } from './journal.ts';
import { multiplyAndRound, percentOf } from './p2p.ts';

// Order-to-cash rules (plan T-18a, docs/adr/0007-t18-order-to-cash-plan.md, defaults D-89 to D-99). Pure functions: the API feeds
// them database state, so the same rules hold whoever calls the API.

// ---------- who may do what (default D-94) ----------

export const O2C_ACTIONS = ['view', 'customer.manage', 'credit.manage', 'so.create', 'so.release', 'credit.release', 'delivery.post', 'invoice.enter', 'invoice.post', 'reverse'] as const;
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
  finance_manager: ['view', 'customer.manage', 'credit.manage', 'credit.release', 'invoice.enter', 'invoice.post', 'reverse'],
  sales_manager: ['view', 'customer.manage', 'so.create', 'so.release'],
  sales_rep: ['view', 'so.create', 'so.release'],
  credit_controller: ['view', 'credit.manage', 'credit.release'],
  dispatcher: ['view', 'delivery.post'],
  ar_clerk: ['view', 'invoice.enter', 'invoice.post'],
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
