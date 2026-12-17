import { addDecimal, compareDecimal, normalizeDecimal, subtractDecimal, sumDecimal } from './decimal.ts';
import type { JournalLineInput } from './journal.ts';

// Banking and treasury rules (plan T-19a, docs/adr/0008-t19-banking-treasury-plan.md, defaults D-129 to D-138). Pure functions:
// the API service and the database guards apply the same rules.

// ---------- who may do what (default D-130) ----------

export const TREASURY_ACTIONS = ['view', 'bank.manage', 'payment.enter', 'payment.approve', 'payment.release', 'reverse', 'statement.import', 'bank.reconcile', 'bank.signoff', 'supplier.bank', 'supplier.bank.verify', 'payment.file', 'transfer.enter', 'bank.entry', 'bank.charge', 'pettycash.custodian', 'pettycash.post', 'facility.manage', 'instrument.enter', 'instrument.approve'] as const;
export type TreasuryAction = (typeof TREASURY_ACTIONS)[number];

/**
 * Treasury actions per role. Approving a payment also needs APPROVE and a limit (`decideApproval`); releasing one also needs the
 * releaser to be an active signatory of the paying bank account within their signing limit. Nobody may enter, approve and release
 * the same payment: three different people (default D-132). Statements are imported and reconciled by finance managers, the CFO
 * and admins, and a reconciliation is signed off by one of them who did not prepare it (T-19b, defaults D-146, D-147). Supplier
 * bank details are entered by AP clerks and finance managers and verified by someone else; payment files are downloaded by finance
 * managers, the CFO and admins (T-19c, default D-156). Transfers between own accounts are entered by AP clerks, finance managers,
 * the CFO and admins, approved and released as payments are; bank charges are entered by AP clerks too, interest and other receipts
 * only by finance managers, the CFO and admins, and every bank entry is posted by a `bank.entry` holder other than its creator
 * (T-19d, default D-166 as built). A petty cash fund's custodian holds `pettycash.custodian` (AP clerks, finance managers); vouchers
 * are posted and counts signed off by `pettycash.post` holders (finance managers, the CFO, admins) who are not the custodian (T-19e, D-174). Facilities are set up by `facility.manage` holders; guarantees and letters of credit are
 * entered by `instrument.enter` holders and approved by `instrument.approve` holders other than their creator (T-19g, D-196).
 */
export const TREASURY_ROLE_ACTIONS: Record<string, readonly TreasuryAction[]> = {
  admin: TREASURY_ACTIONS,
  cfo: TREASURY_ACTIONS.filter(a => a !== 'supplier.bank' && a !== 'pettycash.custodian'),
  ceo: ['view'],
  coo: ['view'],
  finance_manager: ['view', 'bank.manage', 'payment.enter', 'payment.approve', 'payment.release', 'reverse', 'statement.import', 'bank.reconcile', 'bank.signoff', 'supplier.bank', 'supplier.bank.verify', 'payment.file', 'transfer.enter', 'bank.entry', 'bank.charge', 'pettycash.custodian', 'pettycash.post', 'facility.manage', 'instrument.enter', 'instrument.approve'],
  ap_clerk: ['view', 'payment.enter', 'supplier.bank', 'transfer.enter', 'bank.charge', 'pettycash.custodian', 'instrument.enter'],
  auditor: ['view']
};

export const canTreasury = (roles: readonly string[], action: TreasuryAction): boolean => roles.some(r => TREASURY_ROLE_ACTIONS[r]?.includes(action));

/** The approval type of a supplier payment; it is decided only through the payment routes, never through /v1/approvals. */
export const PAYMENT_APPROVAL_TYPE = 'supplier_payment';

// ---------- masking (default D-136) ----------

/** Shows only the last four characters of an account number or IBAN; the rest becomes bullets. Spaces are dropped. */
export function maskAccountNumber(value: string | null | undefined): string {
  const compact = (value ?? '').replace(/\s+/g, '');
  if (!compact) return '';
  if (compact.length <= 4) return '•'.repeat(compact.length);
  return `${'•'.repeat(Math.min(compact.length - 4, 8))}${compact.slice(-4)}`;
}

// ---------- payment allocation (defaults D-133, D-134) ----------

/** One AP open item a payment may settle: an invoice (positive) or a credit or debit note (negative) of the same supplier. */
export interface PaymentItem {
  id: string;
  supplierId: string;
  currency: string;
  /** The item's amount: positive for an invoice, negative for a credit note. */
  amount: string;
  settled: string;
  onHold: boolean;
  /** True when the item is already in another payment that is not posted, reversed or cancelled. */
  inOtherPayment: boolean;
}

/** What is still open on an item (same sign as its amount). */
export const outstandingOf = (item: { amount: string; settled: string }, scale: number) => subtractDecimal(item.amount, item.settled, scale);

/**
 * Checks the lines of a supplier payment (D-133, D-134): each names an open item of the payment's supplier and currency, at most
 * once; an invoice line is positive, a credit-note line negative, never more than what is still open on the item; no item on hold
 * (D-88) or already in another open payment; and the total, the amount that leaves the bank, is positive.
 */
export function paymentAllocationErrors(
  lines: readonly { itemId: string; amount: string }[],
  items: readonly PaymentItem[],
  payment: { supplierId: string; currency: string },
  scale: number
): string[] {
  const errors: string[] = [];
  if (!lines.length) return ['Choose at least one open item to pay'];
  const seen = new Set<string>();
  for (const line of lines) {
    const item = items.find(i => i.id === line.itemId);
    if (!item) {
      errors.push('A line names an item that is not an open payable of the company');
      continue;
    }
    if (seen.has(line.itemId)) errors.push('Each open item may appear once in a payment');
    seen.add(line.itemId);
    if (item.supplierId !== payment.supplierId) errors.push('Every item must belong to the payment supplier');
    if (item.currency.trim() !== payment.currency.trim()) errors.push(`Every item must be in ${payment.currency.trim()}`);
    if (item.onHold) errors.push('An item whose invoice is on hold cannot be paid (default D-88)');
    if (item.inOtherPayment) errors.push('An item is already in another payment that is not posted or cancelled (default D-134)');
    const open = outstandingOf(item, scale);
    const sign = compareDecimal(item.amount, '0', scale);
    const lineSign = compareDecimal(line.amount, '0', scale);
    if (lineSign === 0) errors.push('A payment line cannot be zero');
    else if (lineSign !== sign) errors.push(sign > 0 ? 'An invoice is paid with a positive amount' : 'A credit or debit note is used with a negative amount');
    else if (sign > 0 ? compareDecimal(line.amount, open, scale) > 0 : compareDecimal(line.amount, open, scale) < 0) {
      errors.push(`A line of ${normalizeDecimal(line.amount, scale)} exceeds the ${normalizeDecimal(open, scale)} still open on the item`);
    }
  }
  const total = sumDecimal(lines.map(l => l.amount), scale);
  if (compareDecimal(total, '0', scale) <= 0) errors.push(`The payment total must be positive; credits (${total}) may only reduce what is paid`);
  return errors;
}

/** Suggests paying every open item of a supplier in full: invoices and credit notes together. */
export function payInFull(items: readonly PaymentItem[], scale: number): { itemId: string; amount: string }[] {
  return items.filter(i => compareDecimal(outstandingOf(i, scale), '0', scale) !== 0).map(i => ({ itemId: i.id, amount: outstandingOf(i, scale) }));
}

// ---------- signatories (default D-131) ----------

export interface Signatory {
  userId: string;
  isActive: boolean;
  validFrom: string;
  validTo: string | null;
  /** The most this person may release on one payment, in the account's currency. */
  limit: string;
}

/** Why a person may not release a payment of `amount` on `date` from the account, or an empty list. */
export function signatoryErrors(signatories: readonly Signatory[], userId: string, amount: string, date: string, scale: number): string[] {
  const own = signatories.filter(s => s.userId === userId && s.isActive && s.validFrom <= date && (s.validTo === null || s.validTo >= date));
  if (!own.length) return ['You are not an active signatory of the paying bank account on the payment date (default D-131)'];
  if (!own.some(s => compareDecimal(amount, s.limit, scale) <= 0)) return [`The payment exceeds your signing limit on this account (default D-131)`];
  return [];
}

// ---------- posting (rule TR-PAY-1) ----------

export const SUPPLIER_PAYMENT_RULE = 'TR-PAY-1';

/**
 * Supplier payment (rule TR-PAY-1): Dr AP control for the net amount paid, Cr the bank account's GL account for the same amount.
 * Credit notes netted in the payment only reduce the debit; the sub-ledger settles each item by its own line (default D-133).
 */
export function supplierPaymentPostingLines(
  input: { bankAccountCode: string; apAccountCode: string; amount: string; reference: string; supplier: string },
  scale: number
): JournalLineInput[] {
  if (compareDecimal(input.amount, '0', scale) <= 0) throw new Error('A payment must have a positive amount');
  const description = `Payment ${input.reference} to ${input.supplier}`;
  return [
    { accountCode: input.apAccountCode, debit: input.amount, credit: '0', description },
    { accountCode: input.bankAccountCode, debit: '0', credit: input.amount, description }
  ];
}

/** Adds a settlement to an item and tells whether it is now fully settled. */
export function settle(item: { amount: string; settled: string }, amount: string, scale: number): { settled: string; closed: boolean } {
  const settled = addDecimal(item.settled, amount, scale);
  return { settled, closed: compareDecimal(settled, item.amount, scale) === 0 };
}
