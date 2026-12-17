import { compareDecimal, fromScaled, normalizeDecimal, subtractDecimal, sumDecimal, toScaled } from './decimal.ts';
import type { JournalLineInput } from './journal.ts';

// Realised exchange differences on settlement (plan T-19i, docs/adr/0008-t19-banking-treasury-plan.md sections 33 and 34, defaults
// D-208 to D-217). A payment to a supplier or a receipt from a customer kept in a foreign currency goes through a base-currency
// bank account: the bank leg is the foreign amount at the rate of the payment date, the sub-ledger control account is cleared at
// the base amount the item was booked at, and the difference is the realised exchange gain or loss. Pure functions; the API and
// the database guards apply the same rules.

export const FX_SETTLEMENT_RULE = 'TR-FX-1';

/** Half away from zero, for a quotient of two integers. */
function divideRounded(numerator: bigint, denominator: bigint): bigint {
  const negative = (numerator < 0n) !== (denominator < 0n);
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const q = (2n * n + d) / (2n * d);
  return negative ? -q : q;
}

/**
 * The base carrying amount that settling `portion` of an open item releases (default D-211): the item's booked base amount times
 * the portion over the item amount, rounded in the base currency; the portion that settles the item completely takes what is
 * left of the booked base amount, so the carrying amounts of an item add up to its base amount exactly.
 * `scale` is the item currency's decimals, `baseScale` the base currency's. Signs follow the amounts.
 */
export function carryingBase(
  input: { itemAmount: string; itemBase: string; settledAmount: string; settledBase: string; portion: string },
  scale: number,
  baseScale: number
): string {
  const remaining = subtractDecimal(input.itemAmount, input.settledAmount, scale);
  if (compareDecimal(input.portion, remaining, scale) === 0) return subtractDecimal(input.itemBase, input.settledBase, baseScale);
  const units = divideRounded(toScaled(input.itemBase, baseScale) * toScaled(input.portion, scale), toScaled(input.itemAmount, scale));
  return fromScaled(units, baseScale);
}

/** The rate (base units per foreign unit, eight decimals) that turns `foreignAmount` into `base`; for display and the stored line rate only. */
export function impliedRate(base: string, foreignAmount: string, scale: number, baseScale: number): string {
  const numerator = toScaled(base, baseScale) * 10n ** BigInt(scale) * 100000000n;
  const denominator = toScaled(foreignAmount, scale) * 10n ** BigInt(baseScale);
  return fromScaled(divideRounded(numerator, denominator), 8);
}

/** The realised difference of a settlement: what left or entered the bank less what the items were carried at (positive: more base currency than booked). */
export const settlementDifference = (bankBase: string, carrying: string, baseScale: number): string => subtractDecimal(bankBase, carrying, baseScale);

interface SettlementInput {
  bankAccountCode: string;
  controlAccountCode: string;
  fxAccountCode: string;
  currency: string;
  /** The amount settled in the foreign currency. */
  foreignAmount: string;
  /** The base value the settled items were booked at (sum of the carrying amounts). */
  carrying: string;
  /** The bank leg: the foreign amount at the rate of the payment or receipt date, in the base currency. */
  bankBase: string;
  reference: string;
  party: string;
}

/**
 * Payment to a supplier in a foreign currency (rule TR-FX-1, defaults D-208 to D-211): Dr the AP control account kept in the
 * currency (foreign amount, carrying base value), Cr the base-currency bank account for the bank leg, and the difference to the
 * FX gain or loss account (Dr a loss when more base currency left the bank than the items were booked at, Cr a gain when less).
 */
export function foreignPaymentPostingLines(input: SettlementInput, scale: number, baseScale: number): JournalLineInput[] {
  if (compareDecimal(input.foreignAmount, '0', scale) <= 0) throw new Error('A payment must have a positive amount');
  const text = `Payment ${input.reference} to ${input.party}`;
  const diff = settlementDifference(input.bankBase, input.carrying, baseScale);
  const out: JournalLineInput[] = [
    { accountCode: input.controlAccountCode, debit: normalizeDecimal(input.foreignAmount, scale), credit: '0', currency: input.currency, baseAmount: input.carrying, rate: impliedRate(input.carrying, input.foreignAmount, scale, baseScale), description: text },
    { accountCode: input.bankAccountCode, debit: '0', credit: input.bankBase, description: `${text}, ${input.currency} ${input.foreignAmount}` }
  ];
  const sign = compareDecimal(diff, '0', baseScale);
  if (sign > 0) out.push({ accountCode: input.fxAccountCode, debit: diff, credit: '0', description: `Realised exchange loss, ${input.reference}` });
  if (sign < 0) out.push({ accountCode: input.fxAccountCode, debit: '0', credit: subtractDecimal('0', diff, baseScale), description: `Realised exchange gain, ${input.reference}` });
  return out;
}

/**
 * Receipt from a customer in a foreign currency (rule TR-FX-1, defaults D-208 to D-212), the mirror of the payment: Dr the
 * base-currency bank or cash account for the bank leg, Cr the AR control account kept in the currency (foreign amount, carrying
 * base value), and the difference to the FX gain or loss account (Cr a gain when more base currency came in than the items were
 * booked at, Dr a loss when less).
 */
export function foreignReceiptPostingLines(input: SettlementInput, scale: number, baseScale: number): JournalLineInput[] {
  if (compareDecimal(input.foreignAmount, '0', scale) <= 0) throw new Error('A receipt must have a positive amount');
  const text = `Receipt ${input.reference} from ${input.party}`;
  const diff = settlementDifference(input.bankBase, input.carrying, baseScale);
  const out: JournalLineInput[] = [
    { accountCode: input.bankAccountCode, debit: input.bankBase, credit: '0', description: `${text}, ${input.currency} ${input.foreignAmount}` },
    { accountCode: input.controlAccountCode, debit: '0', credit: normalizeDecimal(input.foreignAmount, scale), currency: input.currency, baseAmount: input.carrying, rate: impliedRate(input.carrying, input.foreignAmount, scale, baseScale), description: text }
  ];
  const sign = compareDecimal(diff, '0', baseScale);
  if (sign > 0) out.push({ accountCode: input.fxAccountCode, debit: '0', credit: diff, description: `Realised exchange gain, ${input.reference}` });
  if (sign < 0) out.push({ accountCode: input.fxAccountCode, debit: subtractDecimal('0', diff, baseScale), credit: '0', description: `Realised exchange loss, ${input.reference}` });
  return out;
}

/** The carrying amounts of one settlement, in item order: each line takes its share and the carrying amounts of the same item add up exactly. */
export function carryingForLines(
  lines: readonly { itemId: string; itemAmount: string; itemBase: string; settledAmount: string; settledBase: string; portion: string }[],
  scale: number,
  baseScale: number
): { itemId: string; carrying: string }[] {
  return lines.map(l => ({ itemId: l.itemId, carrying: carryingBase(l, scale, baseScale) }));
}

export const totalCarrying = (carryings: readonly { carrying: string }[], baseScale: number): string => sumDecimal(carryings.map(c => c.carrying), baseScale);
