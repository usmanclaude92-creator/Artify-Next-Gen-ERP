/**
 * Exact decimal arithmetic on strings, so money is never compared as a floating-point number.
 * Amounts travel through the API and database as decimal strings such as "1250.500".
 */
const DECIMAL = /^-?\d+(\.\d+)?$/;

/** Converts a decimal string to an integer count of 10^-scale units. Throws if it has more digits than `scale`. */
export function toScaled(value: string, scale = 3): bigint {
  if (!DECIMAL.test(value)) throw new Error(`Not a decimal amount: "${value}"`);
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? value.slice(1) : value).split('.');
  if (fraction.length > scale) throw new Error(`"${value}" has more than ${scale} decimal places`);
  const scaled = BigInt(whole + fraction.padEnd(scale, '0'));
  return negative ? -scaled : scaled;
}

/** -1, 0 or 1 like a comparator. */
export function compareDecimal(a: string, b: string, scale = 3): -1 | 0 | 1 {
  const x = toScaled(a, scale);
  const y = toScaled(b, scale);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function isDecimal(value: string): boolean {
  return DECIMAL.test(value);
}
