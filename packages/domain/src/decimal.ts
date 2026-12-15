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

/** Formats a scaled integer back to a decimal string with exactly `scale` decimals ("-0.001", "1250.500"). */
export function fromScaled(value: bigint, scale = 3): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  return `${negative ? '-' : ''}${whole}${scale > 0 ? `.${fraction}` : ''}`;
}

/** Sum of decimal strings, exact, as a decimal string with `scale` decimals. */
export function sumDecimals(values: readonly string[], scale = 3): string {
  return fromScaled(values.reduce((total, v) => total + toScaled(v, scale), 0n), scale);
}

/**
 * `a` times `b`, rounded half away from zero to `scale` decimals, exact (no floating point). Inputs may have up to
 * 12 decimals each, which covers amounts and exchange rates.
 */
export function multiplyDecimal(a: string, b: string, scale = 3): string {
  const product = toScaled(a, 12) * toScaled(b, 12); // scale 24
  const drop = 24 - scale;
  const divisor = 10n ** BigInt(drop);
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const rounded = (abs + divisor / 2n) / divisor;
  return fromScaled(negative ? -rounded : rounded, scale);
}
