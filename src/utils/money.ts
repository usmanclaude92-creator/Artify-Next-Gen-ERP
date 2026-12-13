/**
 * Central money formatting. Amounts are shown with the currency's minor-unit
 * decimals (ISO 4217): OMR, BHD, KWD and JOD use 3 (baisa/fils), JPY uses 0,
 * everything else uses 2.
 */
const CURRENCY_DECIMALS: Record<string, number> = { OMR: 3, BHD: 3, KWD: 3, JOD: 3, JPY: 0 };

export const currencyDecimals = (currency = 'OMR'): number => CURRENCY_DECIMALS[currency.toUpperCase()] ?? 2;

/** Number only, e.g. formatAmount(1250.5) -> "1,250.500". */
export const formatAmount = (amount: number | null | undefined, currency = 'OMR'): string => {
  const decimals = currencyDecimals(currency);
  const value = Number.isFinite(amount) ? (amount as number) : 0;
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
};

/** Currency code and number, e.g. formatMoney(1250.5, 'USD') -> "USD 1,250.50". */
export const formatMoney = (amount: number | null | undefined, currency = 'OMR'): string =>
  `${currency} ${formatAmount(amount, currency)}`;

/** Shorthand for Omani rial amounts, e.g. formatOMR(1250.5) -> "OMR 1,250.500". */
export const formatOMR = (amount: number | null | undefined): string => formatMoney(amount, 'OMR');
