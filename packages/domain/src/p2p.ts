import { compareDecimal, decimalPlaces, fromScaled, isDecimal, subtractDecimal, sumDecimal, toScaled } from './decimal.ts';
import { convertToBase } from './fx.ts';
import type { JournalLineInput } from './journal.ts';

// Procure-to-pay rules (plan T-17a, docs/adr/0006-t17-procure-to-pay-plan.md, defaults D-40 to D-55). Pure functions: the API
// feeds them database state, so the same rules hold whoever calls the API.

/** Decimals of a P2P quantity and of a unit price (default D-51). Amounts use the currency's decimals. */
export const QUANTITY_SCALE = 3;
export const PRICE_SCALE = 6;

const units = (value: string): { units: bigint; scale: number } => {
  if (!isDecimal(value)) throw new Error(`Not a decimal amount: "${value}"`);
  const scale = decimalPlaces(value);
  return { units: toScaled(value, scale), scale };
};

/** Rounds `n` units of 10^-from to 10^-to units, half-up (away from zero), as default D-33. */
function roundUnits(n: bigint, from: number, to: number): bigint {
  if (from <= to) return n * 10n ** BigInt(to - from);
  const divisor = 10n ** BigInt(from - to);
  const negative = n < 0n;
  const abs = negative ? -n : n;
  const q = abs / divisor;
  const rounded = abs % divisor * 2n >= divisor ? q + 1n : q;
  return negative ? -rounded : rounded;
}

/** a × b rounded half-up to `scale` decimals, exactly (no floating point). */
export function multiplyAndRound(a: string, b: string, scale: number): string {
  const x = units(a);
  const y = units(b);
  return fromScaled(roundUnits(x.units * y.units, x.scale + y.scale, scale), scale);
}

/** `percent` % of `amount`, rounded half-up to `scale` decimals (VAT on a line, a tolerance). */
export function percentOf(amount: string, percent: string, scale: number): string {
  const x = units(amount);
  const y = units(percent);
  return fromScaled(roundUnits(x.units * y.units, x.scale + y.scale + 2, scale), scale);
}

const abs = (value: string, scale: number) => (compareDecimal(value, '0', scale) < 0 ? subtractDecimal('0', value, scale) : value);

// ---------- who may do what (default D-45) ----------

export const P2P_ACTIONS = ['view', 'supplier.manage', 'pr.create', 'po.create', 'po.issue', 'receipt.post', 'invoice.enter', 'invoice.post', 'override.approve', 'reverse'] as const;
export type P2PAction = (typeof P2P_ACTIONS)[number];

/**
 * Procure-to-pay actions per role. Kept apart from the global permission catalogue so a procurement role gains nothing in the
 * ledger and a ledger role nothing in purchasing beyond this list. Approving a purchase order also needs APPROVE and a limit
 * (`decideApproval`); approving an invoice override needs `override.approve` and the same.
 */
export const P2P_ROLE_ACTIONS: Record<string, readonly P2PAction[]> = {
  admin: P2P_ACTIONS,
  cfo: P2P_ACTIONS,
  ceo: ['view'],
  coo: ['view'],
  finance_manager: ['view', 'invoice.enter', 'invoice.post', 'override.approve', 'reverse'],
  procurement_manager: ['view', 'supplier.manage', 'pr.create', 'po.create', 'po.issue'],
  buyer: ['view', 'pr.create', 'po.create', 'po.issue'],
  receiver: ['view', 'receipt.post'],
  ap_clerk: ['view', 'invoice.enter', 'invoice.post'],
  auditor: ['view']
};

export const canP2P = (roles: readonly string[], action: P2PAction): boolean => roles.some(r => P2P_ROLE_ACTIONS[r]?.includes(action));

// ---------- amounts ----------

export interface PricedLine {
  quantity: string;
  unitPrice: string;
  /** VAT rate in percent of the line's tax code, for example "5.0000". */
  vatRate: string;
}

/** Net amount and VAT of a line: quantity × unit price, then VAT on the net, each rounded half-up to the currency (D-48). */
export function lineAmounts(line: PricedLine, scale: number): { net: string; vat: string } {
  const net = multiplyAndRound(line.quantity, line.unitPrice, scale);
  return { net, vat: percentOf(net, line.vatRate, scale) };
}

// ---------- three-way match (default D-42: tolerances are company settings, zero by default) ----------

export interface Tolerances {
  /** Allowed unit-price difference, percent of the PO price. */
  pricePercent: string;
  /** Allowed quantity above the accepted received quantity, percent of it. */
  quantityPercent: string;
  /** Allowed difference between the supplier's VAT and the computed VAT, in the currency. */
  vatAmount: string;
}

export interface MatchLineInput {
  lineNo: number;
  quantity: string;
  unitPrice: string;
  vatRate: string;
  po: { unitPrice: string; acceptedQty: string; invoicedQty: string };
}

export interface MatchInput {
  lines: readonly MatchLineInput[];
  /** The supplier's figures as printed on the invoice. */
  stated: { net: string; vat: string; gross: string };
  tolerances: Tolerances;
  scale: number;
}

export type MatchOutcome = 'MATCHED' | 'WITHIN_TOLERANCE' | 'EXCEPTION';

export interface MatchResult {
  outcome: MatchOutcome;
  /** Entry errors: the invoice does not add up and cannot be matched or posted, override or not. */
  errors: string[];
  /** Differences outside tolerance (EXCEPTION) or inside it (WITHIN_TOLERANCE), one message each. */
  exceptions: string[];
  differences: string[];
  lines: { lineNo: number; net: string; vat: string }[];
  computed: { net: string; vat: string; gross: string };
}

/**
 * Line-level three-way match: each invoice line against its PO line (price) and the accepted received quantity of that PO line
 * not yet invoiced (quantity), plus VAT and totals. Exact comparisons on decimals.
 */
export function matchInvoice(input: MatchInput): MatchResult {
  const { scale, tolerances: tol } = input;
  const errors: string[] = [];
  const exceptions: string[] = [];
  const differences: string[] = [];
  const lines = input.lines.map(l => ({ lineNo: l.lineNo, ...lineAmounts(l, scale) }));

  for (const l of input.lines) {
    const where = `Line ${l.lineNo}`;
    if (compareDecimal(l.quantity, '0', QUANTITY_SCALE) <= 0) errors.push(`${where}: the quantity must be more than zero`);
    const priceDiff = abs(subtractDecimal(l.unitPrice, l.po.unitPrice, PRICE_SCALE), PRICE_SCALE);
    if (compareDecimal(priceDiff, '0', PRICE_SCALE) !== 0) {
      const allowed = percentOf(l.po.unitPrice, tol.pricePercent, PRICE_SCALE);
      const text = `${where}: unit price ${l.unitPrice} differs from the purchase order price ${l.po.unitPrice}`;
      if (compareDecimal(priceDiff, allowed, PRICE_SCALE) > 0) exceptions.push(`${text} by more than the ${tol.pricePercent}% tolerance`);
      else differences.push(`${text}, within the ${tol.pricePercent}% tolerance`);
    }
    const open = subtractDecimal(l.po.acceptedQty, l.po.invoicedQty, QUANTITY_SCALE);
    if (compareDecimal(l.quantity, open, QUANTITY_SCALE) > 0) {
      const allowed = percentOf(l.po.acceptedQty, tol.quantityPercent, QUANTITY_SCALE);
      const over = subtractDecimal(l.quantity, open, QUANTITY_SCALE);
      const text = `${where}: quantity ${l.quantity} is more than the ${open} received and not yet invoiced`;
      if (compareDecimal(over, allowed, QUANTITY_SCALE) > 0) exceptions.push(`${text}, beyond the ${tol.quantityPercent}% tolerance`);
      else differences.push(`${text}, within the ${tol.quantityPercent}% tolerance`);
    }
  }

  const net = sumDecimal(lines.map(l => l.net), scale);
  const vat = sumDecimal(lines.map(l => l.vat), scale);
  const gross = sumDecimal([net, vat], scale);
  if (compareDecimal(sumDecimal([input.stated.net, input.stated.vat], scale), input.stated.gross, scale) !== 0) {
    errors.push(`The invoice does not add up: net ${input.stated.net} + VAT ${input.stated.vat} is not the gross ${input.stated.gross}`);
  }
  if (compareDecimal(net, input.stated.net, scale) !== 0) {
    errors.push(`The lines total ${net} net, but the invoice states ${input.stated.net}; enter the lines as printed on the invoice`);
  }
  const vatDiff = abs(subtractDecimal(input.stated.vat, vat, scale), scale);
  if (compareDecimal(vatDiff, '0', scale) !== 0) {
    const text = `The invoice states VAT ${input.stated.vat}; the tax codes give ${vat}`;
    if (compareDecimal(vatDiff, tol.vatAmount, scale) > 0) exceptions.push(`${text}, outside the ${tol.vatAmount} tolerance`);
    else differences.push(`${text}, within the ${tol.vatAmount} tolerance`);
  }
  const outcome: MatchOutcome = exceptions.length > 0 ? 'EXCEPTION' : differences.length > 0 ? 'WITHIN_TOLERANCE' : 'MATCHED';
  return { outcome, errors, exceptions, differences, lines, computed: { net, vat, gross } };
}

// ---------- posting rules (T-26 first slice, default D-40: receipt accrual through GR/IR) ----------

export const RECEIPT_RULE = 'P2P-GRN-1';
export const INVOICE_RULE = 'P2P-INV-1';

export interface ReceiptPostingLine {
  /** The PO line's expense or asset account and its dimensions. */
  accountCode: string;
  value: string;
  description: string;
  costCenter?: string;
  profitCenter?: string;
}

const dims = (l: { costCenter?: string; profitCenter?: string }) => ({ ...(l.costCenter ? { costCenter: l.costCenter } : {}), ...(l.profitCenter ? { profitCenter: l.profitCenter } : {}) });

/** Goods receipt: Dr each line's account, Cr GR/IR clearing for the total (rule P2P-GRN-1). Zero-value lines are left out. */
export function receiptPostingLines(lines: readonly ReceiptPostingLine[], grirAccountCode: string, reference: string, scale: number): JournalLineInput[] {
  const used = lines.filter(l => compareDecimal(l.value, '0', scale) !== 0);
  const total = sumDecimal(used.map(l => l.value), scale);
  return [
    ...used.map(l => ({ accountCode: l.accountCode, debit: l.value, credit: '0', description: l.description, ...dims(l) })),
    { accountCode: grirAccountCode, debit: '0', credit: total, description: `Goods received not invoiced, ${reference}` }
  ];
}

export interface InvoicePostingLine {
  accountCode: string;
  /** GR/IR amount this line clears: the received value of the quantity invoiced. */
  clearing: string;
  /** The invoice line's net amount. */
  net: string;
  description: string;
  costCenter?: string;
  profitCenter?: string;
}

/**
 * Supplier invoice (rule P2P-INV-1): Dr GR/IR for the received value, the price difference to the PO line's own account (default
 * D-40), Dr input VAT per input account, Cr AP control for the gross. Balanced by construction when gross = net + VAT.
 */
export function invoicePostingLines(
  input: { lines: readonly InvoicePostingLine[]; vat: readonly { accountCode: string; amount: string }[]; grirAccountCode: string; apAccountCode: string; gross: string; reference: string; supplier: string },
  scale: number
): JournalLineInput[] {
  const out: JournalLineInput[] = [];
  for (const l of input.lines) {
    if (compareDecimal(l.clearing, '0', scale) !== 0) out.push({ accountCode: input.grirAccountCode, debit: l.clearing, credit: '0', description: `Clears goods received, ${l.description}` });
    const diff = subtractDecimal(l.net, l.clearing, scale);
    const sign = compareDecimal(diff, '0', scale);
    if (sign > 0) out.push({ accountCode: l.accountCode, debit: diff, credit: '0', description: `Price difference, ${l.description}`, ...dims(l) });
    if (sign < 0) out.push({ accountCode: l.accountCode, debit: '0', credit: abs(diff, scale), description: `Price difference, ${l.description}`, ...dims(l) });
  }
  for (const v of input.vat) {
    if (compareDecimal(v.amount, '0', scale) !== 0) out.push({ accountCode: v.accountCode, debit: v.amount, credit: '0', description: `Input VAT, ${input.reference}` });
  }
  out.push({ accountCode: input.apAccountCode, debit: '0', credit: input.gross, description: `Payable to ${input.supplier}, ${input.reference}` });
  return out;
}

// ---------- foreign-currency purchases (plan T-17f, defaults D-76 to D-85) ----------

/**
 * The base amount that goes with `part` of a document-currency amount `whole` whose base value is `wholeBase`, rounded half-up
 * to `baseScale`. When `part` is the whole remainder, the exact remaining base comes back, so nothing is left on GR/IR (D-79).
 */
export function proportionalBase(part: string, whole: string, wholeBase: string, scale: number, baseScale: number): string {
  if (compareDecimal(part, whole, scale) === 0) return fromScaled(toScaled(wholeBase, baseScale), baseScale);
  const w = toScaled(whole, scale);
  if (w === 0n) return fromScaled(0n, baseScale);
  const numerator = toScaled(part, scale) * toScaled(wholeBase, baseScale);
  const negative = numerator < 0n !== w < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = w < 0n ? -w : w;
  const q = (2n * n + d) / (2n * d);
  return fromScaled(negative ? -q : q, baseScale);
}

export interface ForeignInvoicePostingLine extends InvoicePostingLine {
  /** Base value of the GR/IR amount cleared, at the receipt rates (D-79). */
  clearingBase: string;
}

/**
 * Supplier invoice in a foreign currency (rule P2P-INV-1, defaults D-78 to D-80): Dr GR/IR in the base currency for the base value
 * the receipts put there, the price difference and input VAT converted at the invoice rate, Cr the AP control account kept in the
 * invoice currency for the gross at the invoice rate. What is left is the exchange difference between the receipt and invoice
 * rates (and conversion rounding); it goes to the FX gain or loss account, so the voucher balances in the base currency.
 */
export function foreignInvoicePostingLines(
  input: {
    lines: readonly ForeignInvoicePostingLine[];
    vat: readonly { accountCode: string; amount: string }[];
    grirAccountCode: string;
    apAccountCode: string;
    fxAccountCode: string;
    gross: string;
    currency: string;
    rate: string;
    reference: string;
    supplier: string;
  },
  scale: number,
  baseScale: number
): JournalLineInput[] {
  const out: JournalLineInput[] = [];
  const debits: string[] = [];
  const credits: string[] = [];
  for (const l of input.lines) {
    if (compareDecimal(l.clearingBase, '0', baseScale) !== 0) {
      out.push({ accountCode: input.grirAccountCode, debit: l.clearingBase, credit: '0', description: `Clears goods received, ${l.description}` });
      debits.push(l.clearingBase);
    }
    const diff = subtractDecimal(l.net, l.clearing, scale);
    const diffBase = convertToBase(abs(diff, scale), input.rate, baseScale);
    if (compareDecimal(diffBase, '0', baseScale) === 0) continue;
    const text = `Price difference ${input.currency} ${abs(diff, scale)}, ${l.description}`;
    if (compareDecimal(diff, '0', scale) > 0) {
      out.push({ accountCode: l.accountCode, debit: diffBase, credit: '0', description: text, ...dims(l) });
      debits.push(diffBase);
    } else {
      out.push({ accountCode: l.accountCode, debit: '0', credit: diffBase, description: text, ...dims(l) });
      credits.push(diffBase);
    }
  }
  for (const v of input.vat) {
    const amount = convertToBase(v.amount, input.rate, baseScale);
    if (compareDecimal(amount, '0', baseScale) === 0) continue;
    out.push({ accountCode: v.accountCode, debit: amount, credit: '0', description: `Input VAT ${input.currency} ${v.amount}, ${input.reference}` });
    debits.push(amount);
  }
  out.push({ accountCode: input.apAccountCode, debit: '0', credit: input.gross, currency: input.currency, rate: input.rate, description: `Payable to ${input.supplier}, ${input.reference}` });
  credits.push(convertToBase(input.gross, input.rate, baseScale));
  const fx = subtractDecimal(sumDecimal(credits, baseScale), sumDecimal(debits, baseScale), baseScale);
  const sign = compareDecimal(fx, '0', baseScale);
  if (sign > 0) out.push({ accountCode: input.fxAccountCode, debit: fx, credit: '0', description: `Exchange loss between receipt and invoice, ${input.reference}` });
  if (sign < 0) out.push({ accountCode: input.fxAccountCode, debit: '0', credit: abs(fx, baseScale), description: `Exchange gain between receipt and invoice, ${input.reference}` });
  return out;
}

// ---------- returns, credit notes and debit notes (plan T-17d, defaults D-60 to D-67) ----------

export const RETURN_RULE = 'P2P-RET-1';
export const CREDIT_NOTE_RULE = 'P2P-CRN-1';

/**
 * Purchase return (rule P2P-RET-1, default D-61): the receipt in reverse at the PO price. Dr GR/IR for the total, Cr each line's
 * account. Zero-value lines are left out.
 */
export function returnPostingLines(lines: readonly ReceiptPostingLine[], grirAccountCode: string, reference: string, scale: number): JournalLineInput[] {
  const used = lines.filter(l => compareDecimal(l.value, '0', scale) !== 0);
  const total = sumDecimal(used.map(l => l.value), scale);
  return [
    { accountCode: grirAccountCode, debit: total, credit: '0', description: `Goods returned to the supplier, ${reference}` },
    ...used.map(l => ({ accountCode: l.accountCode, debit: '0', credit: l.value, description: l.description, ...dims(l) }))
  ];
}

/**
 * Supplier credit note or our debit note (rule P2P-CRN-1, default D-63): the invoice in reverse. Dr AP control for the gross,
 * Cr GR/IR for the received value of the quantity credited (`clearing`), the price difference back to the PO line's account,
 * Cr input VAT per input account. Balanced by construction when gross = net + VAT.
 */
export function creditNotePostingLines(
  input: { lines: readonly InvoicePostingLine[]; vat: readonly { accountCode: string; amount: string }[]; grirAccountCode: string; apAccountCode: string; gross: string; reference: string; supplier: string },
  scale: number
): JournalLineInput[] {
  const out: JournalLineInput[] = [{ accountCode: input.apAccountCode, debit: input.gross, credit: '0', description: `Credit from ${input.supplier}, ${input.reference}` }];
  for (const l of input.lines) {
    if (compareDecimal(l.clearing, '0', scale) !== 0) out.push({ accountCode: input.grirAccountCode, debit: '0', credit: l.clearing, description: `Goods credited, not yet invoiced again, ${l.description}` });
    const diff = subtractDecimal(l.net, l.clearing, scale);
    const sign = compareDecimal(diff, '0', scale);
    if (sign > 0) out.push({ accountCode: l.accountCode, debit: '0', credit: diff, description: `Price credit, ${l.description}`, ...dims(l) });
    if (sign < 0) out.push({ accountCode: l.accountCode, debit: abs(diff, scale), credit: '0', description: `Price credit, ${l.description}`, ...dims(l) });
  }
  for (const v of input.vat) {
    if (compareDecimal(v.amount, '0', scale) !== 0) out.push({ accountCode: v.accountCode, debit: '0', credit: v.amount, description: `Input VAT reversed, ${input.reference}` });
  }
  return out;
}

/** Due date: the invoice date plus the payment terms in days (default D-52). */
export function dueDate(invoiceDate: string, termsDays: number): string {
  const d = new Date(`${invoiceDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + termsDays);
  return d.toISOString().slice(0, 10);
}

// ---------- T-17e: inspection and closing ----------

/** Delivered quantity on a receipt line: what was accepted plus what was rejected. */
export interface ReceiptSplit {
  accepted: string;
  rejected: string;
}

/**
 * Checks an inspection result (D-72): neither part may be negative and together they must equal the delivered quantity recorded on
 * the receipt (an inspection splits a delivery; it cannot change its size). Returns the problems, empty when it is valid.
 */
export function inspectionErrors(delivered: ReceiptSplit, inspected: ReceiptSplit, where: string): string[] {
  const errors: string[] = [];
  if (!isDecimal(inspected.accepted) || !isDecimal(inspected.rejected) || compareDecimal(inspected.accepted, '0', QUANTITY_SCALE) < 0 || compareDecimal(inspected.rejected, '0', QUANTITY_SCALE) < 0) {
    return [`${where}: the accepted and rejected quantities must be zero or more`];
  }
  const before = sumDecimal([delivered.accepted, delivered.rejected], QUANTITY_SCALE);
  const after = sumDecimal([inspected.accepted, inspected.rejected], QUANTITY_SCALE);
  if (compareDecimal(before, after, QUANTITY_SCALE) !== 0) errors.push(`${where}: accepted plus rejected must equal the ${before} delivered (inspection found ${after})`);
  return errors;
}

/** One order line's counters, as closing sees them. */
export interface CloseCheckLine {
  lineNo: number;
  quantity: string;
  receivedQty: string;
  invoicedQty: string;
  receivedValue: string;
  clearedValue: string;
}

/**
 * Why an issued order cannot be closed yet (D-73): every line's GR/IR must be cleared, that is, everything received has been
 * invoiced in quantity and value. Quantities never received are short-closed and need no document. Empty when it can be closed.
 */
export function closeBlockers(lines: readonly CloseCheckLine[], scale: number): string[] {
  const out: string[] = [];
  for (const l of lines) {
    if (compareDecimal(l.receivedQty, l.invoicedQty, QUANTITY_SCALE) !== 0) out.push(`Line ${l.lineNo}: ${l.receivedQty} received but ${l.invoicedQty} invoiced`);
    else if (compareDecimal(l.receivedValue, l.clearedValue, scale) !== 0) out.push(`Line ${l.lineNo}: ${subtractDecimal(l.receivedValue, l.clearedValue, scale)} is still on GR/IR`);
  }
  return out;
}

/** The quantity of each line that will never be delivered once the order is closed. */
export const shortClosedQty = (l: Pick<CloseCheckLine, 'quantity' | 'receivedQty'>): string => subtractDecimal(l.quantity, l.receivedQty, QUANTITY_SCALE);
