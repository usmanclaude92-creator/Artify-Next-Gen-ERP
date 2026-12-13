import { describe, expect, it } from 'vitest';
import { currencyDecimals, formatAmount, formatMoney, formatOMR } from '@/src/utils/money';

describe('money formatting', () => {
  it('uses 3 decimals for OMR', () => {
    expect(formatOMR(1250.5)).toBe('OMR 1,250.500');
    expect(formatAmount(0.1234)).toBe('0.123');
  });

  it('uses the currency minor unit', () => {
    expect(currencyDecimals('usd')).toBe(2);
    expect(currencyDecimals('KWD')).toBe(3);
    expect(formatMoney(1000, 'USD')).toBe('USD 1,000.00');
    expect(formatMoney(1000, 'JPY')).toBe('JPY 1,000');
  });

  it('treats missing or invalid amounts as zero', () => {
    expect(formatOMR(undefined)).toBe('OMR 0.000');
    expect(formatOMR(null)).toBe('OMR 0.000');
    expect(formatOMR(Number.NaN)).toBe('OMR 0.000');
  });
});
