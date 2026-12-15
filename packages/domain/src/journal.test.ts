import { describe, expect, it } from 'vitest';
import {
  addDecimal,
  checkPostingPeriod,
  currentPostingPeriod,
  formatDecimal,
  fromScaled,
  negateDecimal,
  normalizeDecimal,
  postingDateFor,
  prepareJournalLines,
  reversalLines,
  subtractDecimal,
  sumDecimal,
  type JournalContext,
  type JournalLineInput,
  type PostingPeriod
} from './index.ts';

describe('decimal arithmetic', () => {
  it('adds, subtracts and sums exactly, also beyond 2^53', () => {
    expect(addDecimal('0.1', '0.2')).toBe('0.300');
    expect(subtractDecimal('1000', '400.001')).toBe('599.999');
    expect(sumDecimal(['9007199254740993.000', '0.001'])).toBe('9007199254740993.001');
    expect(sumDecimal([])).toBe('0.000');
    expect(negateDecimal('12.5')).toBe('-12.500');
    expect(normalizeDecimal('5', 2)).toBe('5.00');
    expect(normalizeDecimal('7', 0)).toBe('7');
    expect(fromScaled(-5n, 3)).toBe('-0.005');
  });
  it('formats for messages with thousands separators', () => {
    expect(formatDecimal('1234567.5')).toBe('1,234,567.500');
    expect(formatDecimal('-600')).toBe('-600.000');
    expect(formatDecimal('12', 2)).toBe('12.00');
  });
});

// The demo chart: 1010 is a control account with sub-accounts; 3000 is an inactive test account.
const ctx: JournalContext = {
  baseCurrency: 'OMR',
  currencyScale: code => ({ OMR: 3, USD: 2, JPY: 0 })[code],
  accounts: [
    { id: 'a-1010', code: '1010', name: 'Cash & Bank Balances', isActive: true, childCodes: ['1011', '1012'] },
    { id: 'a-1011', code: '1011', name: 'Bank Muscat', isActive: true, childCodes: [] },
    { id: 'a-4010', code: '4010', name: 'Contract Revenue', isActive: true, childCodes: [] },
    { id: 'a-5010', code: '5010', name: 'Direct Material Purchases', isActive: true, childCodes: [] },
    { id: 'a-9000', code: '9000', name: 'Old account', isActive: false, childCodes: [] }
  ]
};
const l = (accountCode: string, debit: string, credit: string, over: Partial<JournalLineInput> = {}): JournalLineInput => ({ accountCode, debit, credit, description: 'test', ...over });
const errorsOf = (r: ReturnType<typeof prepareJournalLines>) => (r.ok ? [] : r.errors);

describe('prepareJournalLines', () => {
  it('accepts a balanced voucher, takes names from the ledger and computes base amounts and totals', () => {
    const r = prepareJournalLines([l('5010', '1000', '0'), l('1011', '0', '1000.000')], ctx, { post: true });
    expect(r).toMatchObject({ ok: true, totalDebit: '1000.000', totalCredit: '1000.000' });
    if (!r.ok) return;
    expect(r.lines[0]).toMatchObject({ lineNo: 1, accountId: 'a-5010', accountName: 'Direct Material Purchases', debit: '1000.000', credit: '0.000', baseDebit: '1000.000', rate: '1', currency: 'OMR' });
  });
  it('P1: refuses an unbalanced voucher with the same message as the web app', () => {
    expect(errorsOf(prepareJournalLines([l('5010', '1000', '0'), l('1011', '0', '400')], ctx, { post: true }))).toEqual([
      'The voucher is not balanced: debits 1,000.000 against credits 400.000 (difference 600.000)'
    ]);
  });
  it('balances to the baisa: 0.001 off is refused', () => {
    expect(errorsOf(prepareJournalLines([l('5010', '100.001', '0'), l('1011', '0', '100')], ctx, { post: true }))[0]).toMatch(/difference 0.001/);
  });
  it('a draft may be unbalanced but its lines must still be valid', () => {
    expect(prepareJournalLines([l('5010', '100', '0'), l('1011', '0', '40')], ctx, { post: false }).ok).toBe(true);
    expect(prepareJournalLines([l('1010', '100', '0')], ctx, { post: false }).ok).toBe(false);
  });
  it('P5: refuses negative, two-sided, header, inactive and unknown-account lines', () => {
    expect(errorsOf(prepareJournalLines([l('5010', '-500', '0'), l('1011', '0', '-500')], ctx, { post: true }))).toEqual([
      'Line 1: negative amounts are not allowed; enter the amount on the opposite side (or reverse the voucher)',
      'Line 2: negative amounts are not allowed; enter the amount on the opposite side (or reverse the voucher)'
    ]);
    expect(errorsOf(prepareJournalLines([l('5010', '100', '100'), l('1011', '0', '0')], ctx, { post: true }))).toEqual(['Line 1: a line is either a debit or a credit, not both']);
    expect(errorsOf(prepareJournalLines([l('1010', '100', '0'), l('4010', '0', '100')], ctx, { post: true }))).toEqual([
      'Line 1: account 1010 Cash & Bank Balances is a header/control account; post to a sub-account (1011, 1012)'
    ]);
    expect(errorsOf(prepareJournalLines([l('9000', '100', '0'), l('4010', '0', '100')], ctx, { post: true }))).toEqual(['Line 1: account 9000 Old account is inactive']);
    expect(errorsOf(prepareJournalLines([l('9999', '100', '0'), l('4010', '0', '100')], ctx, { post: true }))).toEqual(['Line 1: account 9999 does not exist']);
  });
  it('refuses text, too many decimals and other currencies instead of rounding or converting', () => {
    expect(errorsOf(prepareJournalLines([l('5010', 'abc', '0'), l('1011', '0', '1')], ctx, { post: true }))).toContain('Line 1: amounts must be numbers');
    expect(errorsOf(prepareJournalLines([l('5010', '1.0005', '0'), l('1011', '0', '1.0005')], ctx, { post: true }))).toContain('Line 1: OMR amounts have at most 3 decimals');
    expect(prepareJournalLines([l('5010', '1.5000', '0'), l('1011', '0', '1.5')], ctx, { post: true }).ok).toBe(true); // trailing zeros are fine
    expect(errorsOf(prepareJournalLines([l('5010', '10', '0', { currency: 'usd' }), l('1011', '0', '10')], ctx, { post: true }))[0]).toMatch(/only OMR lines can be posted/);
    expect(errorsOf(prepareJournalLines([l('5010', '10', '0', { currency: 'ZZZ' }), l('1011', '0', '10')], ctx, { post: true }))).toEqual(['Line 1: currency ZZZ is not supported']);
  });
  it('drops blank rows but needs two lines with amounts to post', () => {
    const r = prepareJournalLines([l('5010', '10', '0'), l('1011', '0', '0'), l('1011', '0', '10')], ctx, { post: true });
    expect(r.ok && r.lines.map(x => x.lineNo)).toEqual([1, 2]);
    expect(errorsOf(prepareJournalLines([l('5010', '0', '0'), l('1011', '0', '0')], ctx, { post: true }))).toEqual(['A voucher needs at least two lines with amounts']);
  });
  it('builds a reversal by swapping sides', () => {
    const r = prepareJournalLines([l('5010', '250', '0'), l('1011', '0', '250')], ctx, { post: true });
    if (!r.ok) throw new Error('setup');
    const back = prepareJournalLines(reversalLines(r.lines), ctx, { post: true });
    expect(back.ok && back.lines.map(x => [x.accountCode, x.debit, x.credit])).toEqual([
      ['5010', '0.000', '250.000'],
      ['1011', '250.000', '0.000']
    ]);
  });
});

describe('periods', () => {
  const p = (code: string, startsOn: string, endsOn: string, status: PostingPeriod['status']): PostingPeriod => ({ id: code, code, startsOn, endsOn, status });
  const periods = [p('2026-06', '2026-06-01', '2026-06-30', 'CLOSED'), p('2026-08', '2026-08-01', '2026-08-31', 'OPEN'), p('2026-07', '2026-07-01', '2026-07-31', 'OPEN')];
  it('P2: refuses closed, locked, missing and mismatched periods', () => {
    expect(checkPostingPeriod('2026-06-15', periods[0])).toEqual(['Period 2026-06 is closed in the general ledger; post to an open period']);
    expect(checkPostingPeriod('2026-06-15', { ...periods[0]!, status: 'LOCKED' })).toEqual(['Period 2026-06 is locked in the general ledger; post to an open period']);
    expect(checkPostingPeriod('2027-01-01', undefined)).toEqual(['No fiscal period is defined for posting date 2027-01-01']);
    expect(checkPostingPeriod('2026-09-01', periods[2])[0]).toMatch(/outside period 2026-07/);
    expect(checkPostingPeriod('2026-07-31', periods[2])).toEqual([]);
  });
  it('posts to the earliest open period and clamps the date into it', () => {
    const current = currentPostingPeriod(periods)!;
    expect(current.code).toBe('2026-07');
    expect(postingDateFor(current, '2026-12-15')).toBe('2026-07-31');
    expect(postingDateFor(current, '2026-07-10')).toBe('2026-07-10');
    expect(postingDateFor(current, '2026-01-10')).toBe('2026-07-01');
  });
});
