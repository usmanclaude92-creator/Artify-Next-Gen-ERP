import { describe, expect, it } from 'vitest';
import { fromScaled, multiplyDecimal, prepareJournal, sumDecimals, type JournalContext, type JournalInput } from './index.ts';

const ctx: JournalContext = {
  baseCurrency: 'OMR',
  decimals: { OMR: 3, USD: 2, AED: 2 },
  accounts: [
    { code: '1010', name: 'Cash', isActive: true, isPosting: true },
    { code: '2010', name: 'Payables', isActive: true, isPosting: true },
    { code: '4010', name: 'Revenue', isActive: true, isPosting: true },
    { code: '9999', name: 'Old', isActive: false, isPosting: true },
    { code: '1000', name: 'Assets', isActive: true, isPosting: false, childCodes: ['1010'] }
  ],
  periods: [
    { code: '2026-03', startsOn: '2026-03-01', endsOn: '2026-03-31', gl: 'OPEN', ap: 'OPEN', ar: 'SOFT_CLOSED' },
    { code: '2026-02', startsOn: '2026-02-01', endsOn: '2026-02-28', gl: 'HARD_CLOSED' },
    { code: '2026-01', startsOn: '2026-01-01', endsOn: '2026-01-31', gl: 'SOFT_CLOSED' }
  ],
  rates: { USD: '0.385', AED: '0.105' }
};
const voucher = (lines: JournalInput['lines'], over: Partial<JournalInput> = {}): JournalInput => ({ voucherType: 'JOURNAL', period: '2026-03', postingDate: '2026-03-15', lines, ...over });
const dr = (accountCode: string, debit: string, extra = {}) => ({ accountCode, debit, credit: '0', ...extra });
const cr = (accountCode: string, credit: string, extra = {}) => ({ accountCode, debit: '0', credit, ...extra });
const errorsOf = (r: ReturnType<typeof prepareJournal>) => (r.ok ? [] : r.errors);

describe('decimal helpers', () => {
  it('formats, sums and multiplies exactly', () => {
    expect(fromScaled(1250500n)).toBe('1250.500');
    expect(fromScaled(-1n)).toBe('-0.001');
    expect(fromScaled(5n, 0)).toBe('5');
    expect(sumDecimals(['0.1', '0.2'], 1)).toBe('0.3');
    expect(multiplyDecimal('100.00', '0.385', 3)).toBe('38.500');
    expect(multiplyDecimal('0.01', '0.5', 2)).toBe('0.01'); // half rounds away from zero
    expect(multiplyDecimal('-0.01', '0.5', 2)).toBe('-0.01');
    expect(multiplyDecimal('9007199254740993.00', '1', 2)).toBe('9007199254740993.00');
  });
});

describe('prepareJournal: lines', () => {
  it('accepts a balanced voucher and returns exact totals', () => {
    const r = prepareJournal(voucher([dr('1010', '1250.500'), cr('4010', '1250.500')]), ctx, { post: true });
    expect(r).toMatchObject({ ok: true, totalDebit: '1250.500', totalCredit: '1250.500' });
  });
  it('is exact where floating point is not', () => {
    const r = prepareJournal(voucher([dr('1010', '0.100'), dr('1010', '0.200'), cr('4010', '0.300')]), ctx, { post: true });
    expect(r.ok).toBe(true);
    const big = prepareJournal(voucher([dr('1010', '9007199254740993.000'), cr('4010', '9007199254740993.000')]), ctx, { post: true });
    expect(big.ok).toBe(true);
  });
  it('refuses to post when out of balance by one baisa', () => {
    const r = prepareJournal(voucher([dr('1010', '100.001'), cr('4010', '100.000')]), ctx, { post: true });
    expect(errorsOf(r)[0]).toMatch(/not balanced.*difference 0\.001/);
  });
  it('refuses negative, two-sided and non-numeric lines, with the line number', () => {
    expect(errorsOf(prepareJournal(voucher([dr('1010', '-5.000'), cr('4010', '5.000')]), ctx, { post: false }))[0]).toMatch(/^Line 1: negative/);
    expect(errorsOf(prepareJournal(voucher([{ accountCode: '1010', debit: '5.000', credit: '5.000' }, cr('4010', '5.000')]), ctx, { post: false }))[0]).toMatch(/not both/);
    expect(errorsOf(prepareJournal(voucher([dr('1010', 'abc'), cr('4010', '5.000')]), ctx, { post: false }))[0]).toMatch(/decimal numbers/);
    expect(errorsOf(prepareJournal(voucher([dr('1010', '1.0000000000001'), cr('4010', '1')]), ctx, { post: false }))[0]).toMatch(/decimal numbers/);
  });
  it('refuses unknown, inactive and header accounts', () => {
    const errors = errorsOf(prepareJournal(voucher([dr('0000', '5.000'), dr('9999', '5.000'), cr('1000', '10.000')]), ctx, { post: false }));
    expect(errors[0]).toMatch(/0000 does not exist/);
    expect(errors[1]).toMatch(/inactive/);
    expect(errors[2]).toMatch(/header\/control account; post to a sub-account \(1010\)/);
  });
  it('drops blank lines and needs two real lines to post, but allows a draft', () => {
    const blank = prepareJournal(voucher([dr('1010', '5.000'), { accountCode: '4010', debit: '0', credit: '0' }, cr('4010', '5.000')]), ctx, { post: true });
    expect(blank.ok && blank.lines.length).toBe(2);
    expect(errorsOf(prepareJournal(voucher([dr('1010', '5.000')]), ctx, { post: true }))[0]).toMatch(/at least two lines/);
    expect(prepareJournal(voucher([dr('1010', '5.000')]), ctx, { post: false }).ok).toBe(true);
  });
  it('refuses more decimals than the currency allows instead of rounding', () => {
    expect(errorsOf(prepareJournal(voucher([dr('1010', '1.0005'), cr('4010', '1.0005')], { currency: 'USD' }), ctx, { post: true }))[0]).toMatch(/at most 2 decimal places/);
  });
});

describe('prepareJournal: currencies', () => {
  it('derives base amounts from the rate table, never from the caller', () => {
    const r = prepareJournal(voucher([dr('1010', '100.00', { currency: 'USD' }), cr('4010', '38.500')]), ctx, { post: true });
    expect(r).toMatchObject({ ok: true, totalDebit: '38.500', totalCredit: '38.500' });
    expect(r.ok && r.lines[0]).toMatchObject({ currency: 'USD', exchangeRate: '0.385', baseDebit: '38.500' });
  });
  it('uses a supplied rate other than 1, and refuses a missing rate or an unknown currency', () => {
    const supplied = prepareJournal(voucher([dr('1010', '100.00', { currency: 'USD', exchangeRate: '0.4' }), cr('4010', '40.000')]), ctx, { post: true });
    expect(supplied.ok && supplied.totalDebit).toBe('40.000');
    expect(errorsOf(prepareJournal(voucher([dr('1010', '10.00', { currency: 'AED', exchangeRate: '0' }), cr('4010', '1.050')]), { ...ctx, rates: {} }, { post: true }))[0]).toMatch(/no exchange rate from AED to OMR/);
    expect(errorsOf(prepareJournal(voucher([dr('1010', '10.00', { currency: 'XYZ' }), cr('4010', '1.050')]), ctx, { post: true }))[0]).toMatch(/XYZ is not supported/);
  });
});

describe('prepareJournal: fiscal period', () => {
  const lines = [dr('1010', '5.000'), cr('4010', '5.000')];
  it('posts into an open period', () => {
    expect(prepareJournal(voucher(lines), ctx, { post: true }).ok).toBe(true);
  });
  it('refuses soft- and hard-closed periods, a date outside the period and a date in another period', () => {
    expect(errorsOf(prepareJournal(voucher(lines, { period: '2026-01', postingDate: '2026-01-10' }), ctx, { post: true }))[0]).toMatch(/soft-closed/);
    expect(errorsOf(prepareJournal(voucher(lines, { period: '2026-02', postingDate: '2026-02-10' }), ctx, { post: true }))[0]).toMatch(/hard-closed/);
    expect(errorsOf(prepareJournal(voucher(lines, { postingDate: '2026-04-02' }), ctx, { post: true }))[0]).toMatch(/outside period 2026-03/);
    expect(errorsOf(prepareJournal(voucher(lines, { period: '2026-02', postingDate: '2026-03-02' }), ctx, { post: true }))[0]).toMatch(/outside period 2026-02/);
    expect(errorsOf(prepareJournal(voucher(lines, { period: '2026-04', postingDate: '2026-03-02' }), ctx, { post: true }))[0]).toMatch(/belongs to period 2026-03, not 2026-04/);
  });
  it('refuses a period that is not defined, except for year-end vouchers', () => {
    expect(errorsOf(prepareJournal(voucher(lines, { period: '2027-01', postingDate: '2027-01-05' }), ctx, { post: true }))[0]).toMatch(/No fiscal period is defined/);
    expect(prepareJournal(voucher(lines, { period: '2027-01', postingDate: '2027-01-05', voucherType: 'YEAR_END' }), ctx, { post: true }).ok).toBe(true);
  });
  it('checks the sub-ledger status for AP and AR vouchers only', () => {
    expect(prepareJournal(voucher(lines, { voucherType: 'AP_INVOICE' }), ctx, { post: true }).ok).toBe(true);
    expect(errorsOf(prepareJournal(voucher(lines, { voucherType: 'AR_INVOICE' }), ctx, { post: true }))[0]).toMatch(/closed for accounts receivable/);
    expect(errorsOf(prepareJournal(voucher(lines, { voucherType: 'RECEIPT' }), ctx, { post: true }))[0]).toMatch(/closed for accounts receivable/);
    expect(prepareJournal(voucher(lines), ctx, { post: true }).ok).toBe(true);
  });
  it('does not check balance or period for a draft', () => {
    expect(prepareJournal(voucher([dr('1010', '5.000'), cr('4010', '4.000')], { period: '2026-02', postingDate: '2026-02-10' }), ctx, { post: false }).ok).toBe(true);
  });
});
