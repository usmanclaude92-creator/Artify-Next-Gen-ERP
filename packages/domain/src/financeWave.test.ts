import { describe, expect, it } from 'vitest';
import {
  checkDeactivation,
  checkNewAccount,
  checkPeriodTransition,
  checkYearEndReady,
  convertToBase,
  dueRuns,
  isValidRate,
  nextRunDate,
  prepareJournalLines,
  rateOn,
  reversalLines,
  revaluationDifference,
  yearEndClosingLines,
  type CalendarPeriod,
  type JournalContext
} from './index.ts';

// Plan T-16b, d, e, g, h: rules behind the owner-decision defaults D-31 to D-38.

const months = (statuses: string): CalendarPeriod[] =>
  [...statuses].map((s, i) => ({
    id: `p${i + 1}`,
    code: `2026-${String(i + 1).padStart(2, '0')}`,
    fiscalYear: 2026,
    periodNo: i + 1,
    startsOn: `2026-${String(i + 1).padStart(2, '0')}-01`,
    endsOn: `2026-${String(i + 1).padStart(2, '0')}-28`,
    status: s === 'O' ? 'OPEN' : s === 'C' ? 'CLOSED' : 'LOCKED'
  }));

describe('period control (D-31)', () => {
  it('closes in order, reopens in reverse order and locks only closed periods, in order', () => {
    const p = months('LLCCCCOOOOOO');
    expect(checkPeriodTransition(p, 'p7', 'CLOSE')).toEqual([]);
    expect(checkPeriodTransition(p, 'p8', 'CLOSE')[0]).toMatch(/earlier open periods first \(2026-07\)/);
    expect(checkPeriodTransition(p, 'p6', 'REOPEN')).toEqual([]);
    expect(checkPeriodTransition(p, 'p5', 'REOPEN')[0]).toMatch(/later periods first \(2026-06\)/);
    expect(checkPeriodTransition(p, 'p2', 'REOPEN')[0]).toMatch(/locked .* cannot be reopened/);
    expect(checkPeriodTransition(p, 'p7', 'REOPEN')[0]).toMatch(/already open/);
    expect(checkPeriodTransition(p, 'p3', 'LOCK')).toEqual([]);
    expect(checkPeriodTransition(p, 'p4', 'LOCK')[0]).toMatch(/earlier periods first \(2026-03\)/);
    expect(checkPeriodTransition(p, 'p7', 'LOCK')[0]).toMatch(/Close period 2026-07 before locking/);
    expect(checkPeriodTransition(p, 'nope', 'CLOSE')[0]).toMatch(/does not exist/);
  });

  it('is ready for year-end only with periods 1-11 closed and period 12 open (D-32)', () => {
    expect(checkYearEndReady(months('CCCCCCCCCCCO'), 2026)).toMatchObject({ ok: true, last: { id: 'p12' } });
    expect(checkYearEndReady(months('CCCCCCOOOOOO'), 2026)).toMatchObject({ ok: false });
    expect(checkYearEndReady(months('CCCCCCCCCCCC'), 2026)).toMatchObject({ ok: false, errors: [expect.stringMatching(/must be open/)] });
    expect(checkYearEndReady(months('O'), 2030)).toMatchObject({ ok: false, errors: ['Fiscal year 2030 has no periods'] });
  });

  it('moves the year result to retained earnings: a profit is credited, revenue and expenses end at zero', () => {
    const lines = yearEndClosingLines(
      [
        { accountCode: '4010', accountClass: 'REVENUE', net: '-1000.000' },
        { accountCode: '6010', accountClass: 'EXPENSE', net: '400.500' },
        { accountCode: '1011', accountClass: 'ASSET', net: '999.000' },
        { accountCode: '6020', accountClass: 'EXPENSE', net: '0.000' }
      ],
      '3020',
      3,
      2026
    );
    expect(lines.map(l => [l.accountCode, l.debit, l.credit])).toEqual([
      ['4010', '1000.000', '0'],
      ['6010', '0', '400.500'],
      ['3020', '0', '599.500']
    ]);
    expect(yearEndClosingLines([{ accountCode: '6010', accountClass: 'EXPENSE', net: '10.000' }], '3020', 3, 2026).at(-1)).toMatchObject({ accountCode: '3020', debit: '10.000' });
    expect(yearEndClosingLines([], '3020', 3, 2026)).toEqual([]);
  });
});

describe('exchange rates and revaluation (D-33, D-38)', () => {
  it('converts exactly and rounds half-up away from zero to the base decimals', () => {
    expect(convertToBase('100.00', '0.38450000', 3)).toBe('38.450');
    expect(convertToBase('1.30', '0.3845', 3)).toBe('0.500'); // 0.49985 -> 0.500
    expect(convertToBase('1.10', '0.3845', 3)).toBe('0.423'); // 0.42295 -> 0.423
    expect(convertToBase('-1.10', '0.3845', 3)).toBe('-0.423');
    expect(convertToBase('1000', '0.1047', 3)).toBe('104.700');
    expect(isValidRate('0.38450000')).toBe(true);
    expect(isValidRate('0.123456789')).toBe(false);
    expect(isValidRate('0')).toBe(false);
    expect(isValidRate('-1')).toBe(false);
  });

  it('uses the latest rate on or before the date', () => {
    const rates = [
      { rateDate: '2026-01-01', rate: '0.3845' },
      { rateDate: '2026-11-30', rate: '0.3850' },
      { rateDate: '2026-12-31', rate: '0.3860' }
    ];
    expect(rateOn(rates, '2026-12-15')?.rate).toBe('0.3850');
    expect(rateOn(rates, '2026-12-31')?.rate).toBe('0.3860');
    expect(rateOn(rates, '2025-12-31')).toBeUndefined();
  });

  it('computes the unrealised difference of a monetary account', () => {
    expect(revaluationDifference({ foreignBalance: '1000.00', foreignScale: 2, baseBalance: '384.500', baseScale: 3, rate: '0.3860' })).toBe('1.500');
    expect(revaluationDifference({ foreignBalance: '-1000.00', foreignScale: 2, baseBalance: '-384.500', baseScale: 3, rate: '0.3860' })).toBe('-1.500');
    expect(revaluationDifference({ foreignBalance: '0', foreignScale: 2, baseBalance: '0', baseScale: 3, rate: '0.3860' })).toBe('0.000');
  });

  const ctx: JournalContext = {
    baseCurrency: 'OMR',
    currencyScale: code => ({ OMR: 3, USD: 2, JPY: 0 })[code],
    rateFor: code => ({ USD: '0.3845' })[code],
    accounts: [
      { id: 'a-1016', code: '1016', name: 'USD Bank', isActive: true, childCodes: [], currency: 'USD' },
      { id: 'a-4010', code: '4010', name: 'Revenue', isActive: true, childCodes: [] },
      { id: 'a-6050', code: '6050', name: 'FX', isActive: true, childCodes: [] }
    ]
  };

  it('posts foreign-currency lines at the rate in force and balances in the base currency', () => {
    const r = prepareJournalLines(
      [
        { accountCode: '1016', debit: '1000.00', credit: '0', currency: 'USD' },
        { accountCode: '4010', debit: '0', credit: '384.500' }
      ],
      ctx,
      { post: true }
    );
    expect(r).toMatchObject({ ok: true, totalDebit: '384.500', totalCredit: '384.500' });
    if (r.ok) expect(r.lines[0]).toMatchObject({ currency: 'USD', rate: '0.3845', debit: '1000.00', baseDebit: '384.500' });
    // A reversal keeps the original rate even when today's rate differs.
    if (r.ok) {
      const later = { ...ctx, rateFor: () => '0.9999' };
      const rev = prepareJournalLines(reversalLines(r.lines), later, { post: true });
      expect(rev).toMatchObject({ ok: true, totalDebit: '384.500' });
    }
  });

  it('refuses a currency without a rate and a line in the wrong currency for the account', () => {
    const r = prepareJournalLines(
      [
        { accountCode: '4010', debit: '10', credit: '0', currency: 'JPY' },
        { accountCode: '1016', debit: '0', credit: '3.845' }
      ],
      ctx,
      { post: true }
    );
    expect(r.ok ? [] : r.errors).toEqual(['Line 1: no JPY exchange rate is set on or before the posting date', 'Line 2: account 1016 USD Bank is kept in USD; enter the line in USD']);
    const reval = prepareJournalLines(
      [
        { accountCode: '1016', debit: '1.500', credit: '0' },
        { accountCode: '6050', debit: '0', credit: '1.500' }
      ],
      ctx,
      { post: true, voucherType: 'FX_REVALUATION' }
    );
    expect(reval.ok).toBe(true);
  });
});

describe('chart rules (D-35)', () => {
  const codes = new Set(['1010', '1011']);
  it('checks codes, class and parents', () => {
    expect(checkNewAccount({ code: '1016', accountClass: 'ASSET', existingCodes: codes, parent: { code: '1010', accountClass: 'ASSET', isActive: true, hasPostedLines: false, hasChildren: true } })).toEqual([]);
    expect(checkNewAccount({ code: '10A', accountClass: 'ASSET', existingCodes: codes })[0]).toMatch(/3 to 10 digits/);
    expect(checkNewAccount({ code: '1011', accountClass: 'ASSET', existingCodes: codes })[0]).toMatch(/already exists/);
    expect(checkNewAccount({ code: '1017', accountClass: 'EXPENSE', existingCodes: codes, parent: { code: '1010', accountClass: 'ASSET', isActive: true, hasPostedLines: false, hasChildren: true } })[0]).toMatch(/takes its parent's class/);
    expect(checkNewAccount({ code: '10111', accountClass: 'ASSET', existingCodes: codes, parent: { code: '1011', accountClass: 'ASSET', isActive: true, hasPostedLines: true, hasChildren: false } })[0]).toMatch(/already has postings/);
  });
  it('deactivates only a cleared, unused account without active sub-accounts', () => {
    expect(checkDeactivation({ code: '1016', balanceIsZero: true, draftLines: 0, activeChildren: 0 })).toEqual([]);
    expect(checkDeactivation({ code: '1011', balanceIsZero: false, draftLines: 2, activeChildren: 1 })).toHaveLength(3);
  });
});

describe('recurring journals (D-36)', () => {
  it('keeps the day of month, clamped to the month end', () => {
    expect(nextRunDate('2026-01-31', 'MONTHLY', 31)).toBe('2026-02-28');
    expect(nextRunDate('2026-02-28', 'MONTHLY', 31)).toBe('2026-03-31');
    expect(nextRunDate('2026-11-30', 'QUARTERLY', 30)).toBe('2027-02-28');
    expect(nextRunDate('2028-02-29', 'YEARLY', 29)).toBe('2029-02-28');
  });
  it('lists the due runs up to a date and the end date', () => {
    expect(dueRuns('2026-10-31', '2026-12-15', 'MONTHLY', 31, null)).toEqual({ dates: ['2026-10-31', '2026-11-30'], next: '2026-12-31' });
    expect(dueRuns('2026-10-31', '2027-06-30', 'MONTHLY', 31, '2026-12-31')).toEqual({ dates: ['2026-10-31', '2026-11-30', '2026-12-31'], next: '2027-01-31' });
    expect(dueRuns('2026-12-31', '2026-12-15', 'MONTHLY', 31, null).dates).toEqual([]);
  });
});
