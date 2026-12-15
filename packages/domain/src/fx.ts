import { decimalPlaces, fromScaled, isDecimal, toScaled } from './decimal.ts';

// Exchange rates and FX revaluation (plan T-16d and T-16h). Defaults D-33 (owner decision Q-5): a rate is the number of base
// units for ONE foreign unit, kept to 8 decimals; base amounts are rounded half-up (away from zero) to the base currency's
// minor units; the closing rate of a period is the latest rate on or before its last day. No external feed.

export const RATE_SCALE = 8;

/** `value` rounded half-up (away from zero) from `fromScale` decimals to `toScale` decimals. */
function roundUnits(units: bigint, fromScale: number, toScale: number): bigint {
  if (fromScale <= toScale) return units * 10n ** BigInt(toScale - fromScale);
  const divisor = 10n ** BigInt(fromScale - toScale);
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const rounded = (abs + divisor / 2n) / divisor;
  return negative ? -rounded : rounded;
}

/** Whether `rate` is a positive decimal with at most 8 decimals. */
export function isValidRate(rate: string): boolean {
  return isDecimal(rate) && decimalPlaces(rate) <= RATE_SCALE && toScaled(rate, RATE_SCALE) > 0n;
}

/** `amount` (in a foreign currency) times `rate`, rounded half-up to `baseScale` decimals. Exact: no floating point. */
export function convertToBase(amount: string, rate: string, baseScale: number): string {
  const amountScale = decimalPlaces(amount);
  const product = toScaled(amount, amountScale) * toScaled(rate, RATE_SCALE);
  return fromScaled(roundUnits(product, amountScale + RATE_SCALE, baseScale), baseScale);
}

export interface DatedRate {
  /** ISO date the rate applies from. */
  rateDate: string;
  rate: string;
}

/** The latest rate on or before `date` (the rate in force that day), or undefined when there is none. */
export function rateOn<R extends DatedRate>(rates: readonly R[], date: string): R | undefined {
  let best: R | undefined;
  for (const r of rates) if (r.rateDate <= date && (!best || r.rateDate > best.rateDate)) best = r;
  return best;
}

export interface RevaluationInput {
  /** Balance of the account in its own currency (debit minus credit), for example "1000.00". */
  foreignBalance: string;
  foreignScale: number;
  /** Balance of the same account in the base currency (debit minus credit). */
  baseBalance: string;
  baseScale: number;
  /** Closing rate: base units per foreign unit. */
  rate: string;
}

/**
 * The unrealised exchange difference of a monetary account: the foreign balance at the closing rate minus what the books carry
 * in the base currency. Positive means the account must be debited (a gain on an asset, a loss on a liability).
 */
export function revaluationDifference(input: RevaluationInput): string {
  const target = toScaled(convertToBase(fromScaled(toScaled(input.foreignBalance, input.foreignScale), input.foreignScale), input.rate, input.baseScale), input.baseScale);
  return fromScaled(target - toScaled(input.baseBalance, input.baseScale), input.baseScale);
}
