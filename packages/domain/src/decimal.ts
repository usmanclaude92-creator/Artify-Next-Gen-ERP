/**
 * Exact decimal arithmetic on strings, so money is never compared as a floating-point number.
 * Amounts travel through the API and database as decimal strings such as "1250.500".
 */
const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * Converts a decimal string to an integer count of 10^-scale units. Throws if it has more significant digits than `scale`;
 * trailing zeros beyond it are exact and accepted (a database value "250.000" is 250.00 in a currency with 2 decimals, T-17f).
 */
export function toScaled(value: string, scale = 3): bigint {
  if (!DECIMAL.test(value)) throw new Error(`Not a decimal amount: "${value}"`);
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? value.slice(1) : value).split('.');
  if (fraction.length > scale && /[^0]/.test(fraction.slice(scale))) throw new Error(`"${value}" has more than ${scale} decimal places`);
  const scaled = BigInt(whole + fraction.slice(0, scale).padEnd(scale, '0'));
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

/** Number of digits after the decimal point ("12.50" has 2). */
export function decimalPlaces(value: string): number {
  if (!DECIMAL.test(value)) throw new Error(`Not a decimal amount: "${value}"`);
  return value.split('.')[1]?.length ?? 0;
}

/** Turns an integer count of 10^-scale units back into a decimal string with exactly `scale` decimals ("1250.500"). */
export function fromScaled(units: bigint, scale = 3): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(scale + 1, '0');
  const whole = scale > 0 ? digits.slice(0, -scale) : digits;
  const fraction = scale > 0 ? `.${digits.slice(-scale)}` : '';
  return `${negative ? '-' : ''}${whole}${fraction}`;
}

/** The canonical form with exactly `scale` decimals ("5" -> "5.000"). Throws if `value` has more decimals than `scale`. */
export const normalizeDecimal = (value: string, scale = 3): string => fromScaled(toScaled(value, scale), scale);

export const addDecimal = (a: string, b: string, scale = 3): string => fromScaled(toScaled(a, scale) + toScaled(b, scale), scale);
export const subtractDecimal = (a: string, b: string, scale = 3): string => fromScaled(toScaled(a, scale) - toScaled(b, scale), scale);
export const negateDecimal = (a: string, scale = 3): string => fromScaled(-toScaled(a, scale), scale);
export const sumDecimal = (values: readonly string[], scale = 3): string => fromScaled(values.reduce((total, v) => total + toScaled(v, scale), 0n), scale);
export const isZeroDecimal = (value: string, scale = 3): boolean => toScaled(value, scale) === 0n;

/** For messages: thousands separators and exactly `scale` decimals ("1,250.500"). Not for storage. */
export function formatDecimal(value: string, scale = 3): string {
  const [whole = '0', fraction] = normalizeDecimal(value, scale).split('.');
  const negative = whole.startsWith('-');
  const grouped = (negative ? whole.slice(1) : whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}
