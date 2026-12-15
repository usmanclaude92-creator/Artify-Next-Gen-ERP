// T-17g (ADR 0006 section 18, defaults D-85 to D-88): AP aging and the payment proposal handed to Treasury. Both are computed
// from the open items on request and never stored; nothing is paid, approved or reserved until Wave 4 (payments) exists.

import { compareDecimal, normalizeDecimal, sumDecimal } from './decimal.ts';

export const AGING_BUCKETS = ['CURRENT', 'DAYS_1_30', 'DAYS_31_60', 'DAYS_61_90', 'OVER_90'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

const DAY_MS = 86_400_000;
const utc = (isoDate: string): number => Date.parse(`${isoDate}T00:00:00Z`);

/** Whole days an item is past its due date on `asOf` (0 or less: not yet due). */
export const daysPastDue = (dueDate: string, asOf: string): number => Math.round((utc(asOf) - utc(dueDate)) / DAY_MS);

/** Default D-85: not yet due (due on or after the date), then 1-30, 31-60, 61-90 and over 90 days past due. */
export function agingBucket(days: number): AgingBucket {
  if (days <= 0) return 'CURRENT';
  if (days <= 30) return 'DAYS_1_30';
  if (days <= 60) return 'DAYS_31_60';
  if (days <= 90) return 'DAYS_61_90';
  return 'OVER_90';
}

/** An open AP item as the sub-ledger lists it: an invoice (positive) or a credit or debit note (negative). */
export interface PayableItem {
  id: string;
  documentType: 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  documentNumber: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  dueDate: string;
  currency: string;
  amount: string;
  baseAmount: string;
  onHold: boolean;
}

export type BucketAmounts = Record<AgingBucket, string>;

export interface AgingRow {
  supplierId: string;
  supplierName: string;
  currency: string;
  buckets: BucketAmounts;
  total: string;
  baseBuckets: BucketAmounts;
  baseTotal: string;
}

export interface AgingReport {
  asOf: string;
  rows: AgingRow[];
  /** All suppliers and currencies, in the base currency at the items' booking rates. */
  baseBuckets: BucketAmounts;
  baseTotal: string;
}

const bucketSums = (items: readonly PayableItem[], asOf: string, pick: (i: PayableItem) => string, scale: number): BucketAmounts =>
  Object.fromEntries(AGING_BUCKETS.map(b => [b, sumDecimal(items.filter(i => agingBucket(daysPastDue(i.dueDate, asOf)) === b).map(pick), scale)])) as BucketAmounts;

const groupKey = (i: PayableItem) => `${i.supplierName}\u0000${i.supplierId}\u0000${i.currency}`;

function groupBySupplier(items: readonly PayableItem[]): PayableItem[][] {
  const groups = new Map<string, PayableItem[]>();
  for (const i of items) groups.set(groupKey(i), [...(groups.get(groupKey(i)) ?? []), i]);
  return [...groups.keys()].sort().map(k => groups.get(k)!);
}

/**
 * Aging of the open items on a date, per supplier and currency (D-85). Each item, a credit or debit note included, is aged by the
 * due date the sub-ledger recorded for it. Amounts on hold are aged like the others.
 */
export function agePayables(items: readonly PayableItem[], asOf: string, scaleOf: (currency: string) => number, baseScale: number): AgingReport {
  const rows = groupBySupplier(items).map(group => {
    const { supplierId, supplierName, currency } = group[0]!;
    const scale = scaleOf(currency);
    return {
      supplierId,
      supplierName,
      currency,
      buckets: bucketSums(group, asOf, i => i.amount, scale),
      total: sumDecimal(group.map(i => i.amount), scale),
      baseBuckets: bucketSums(group, asOf, i => i.baseAmount, baseScale),
      baseTotal: sumDecimal(group.map(i => i.baseAmount), baseScale)
    };
  });
  return { asOf, rows, baseBuckets: bucketSums(items, asOf, i => i.baseAmount, baseScale), baseTotal: sumDecimal(items.map(i => i.baseAmount), baseScale) };
}

export type ProposalExclusion = 'CREDIT_EXCEEDS_DUE';

export interface ProposalGroup {
  supplierId: string;
  supplierName: string;
  currency: string;
  /** Invoices due by the date and every open credit or debit note of the supplier in that currency. */
  items: PayableItem[];
  amount: string;
  baseAmount: string;
  /** False when the credits are at least what is due: nothing is proposed for this supplier and currency. */
  proposed: boolean;
  exclusion: ProposalExclusion | null;
}

export interface PaymentProposal {
  payBy: string;
  groups: ProposalGroup[];
  /** Items due by the date that are on hold: never proposed (D-86). */
  held: PayableItem[];
  /** Proposed amounts per currency, and their total in the base currency at the booking rates. */
  totals: { currency: string; amount: string; baseAmount: string }[];
  baseTotal: string;
}

/**
 * Payment proposal (D-86): invoices due on or before `payBy` and not on hold, netted per supplier and currency with every open
 * credit or debit note of that supplier and currency whose invoice is not on hold, whatever its due date (so a payment never
 * ignores a credit already granted). A supplier whose net is zero or less is listed but not proposed. Amounts stay in the
 * document currency; the base amounts are at the booking rates, as realised FX on payment belongs to Wave 4.
 */
export function paymentProposal(items: readonly PayableItem[], payBy: string, scaleOf: (currency: string) => number, baseScale: number): PaymentProposal {
  const isNote = (i: PayableItem) => i.documentType !== 'INVOICE';
  const held = items.filter(i => i.onHold && !isNote(i) && i.dueDate <= payBy);
  const eligible = items.filter(i => !i.onHold && (isNote(i) || i.dueDate <= payBy));
  const groups: ProposalGroup[] = groupBySupplier(eligible)
    .filter(group => group.some(i => !isNote(i)))
    .map(group => {
      const { supplierId, supplierName, currency } = group[0]!;
      const scale = scaleOf(currency);
      const amount = sumDecimal(group.map(i => i.amount), scale);
      const proposed = compareDecimal(amount, '0', scale) > 0;
      return {
        supplierId,
        supplierName,
        currency,
        items: [...group].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.documentNumber.localeCompare(b.documentNumber)),
        amount,
        baseAmount: sumDecimal(group.map(i => i.baseAmount), baseScale),
        proposed,
        exclusion: proposed ? null : 'CREDIT_EXCEEDS_DUE'
      };
    });
  const currencies = [...new Set(groups.filter(g => g.proposed).map(g => g.currency))].sort();
  const totals = currencies.map(currency => {
    const mine = groups.filter(g => g.proposed && g.currency === currency);
    return { currency, amount: sumDecimal(mine.map(g => g.amount), scaleOf(currency)), baseAmount: sumDecimal(mine.map(g => g.baseAmount), baseScale) };
  });
  return { payBy, groups, held, totals, baseTotal: normalizeDecimal(sumDecimal(totals.map(t => t.baseAmount), baseScale), baseScale) };
}
