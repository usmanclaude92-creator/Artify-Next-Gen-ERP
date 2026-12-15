import { describe, expect, it } from 'vitest';
import { prepareJournalEntry, childCodes, type NewJournalEntry, type PostingContext } from '@/src/modules/finance/services/financeValidation';
import { initialChartOfAccounts, initialCurrencyRates, initialFiscalPeriods } from '@/src/modules/finance/data/initialFinanceData';
import { currencyDecimals } from '@/src/utils/money';
import { prepareJournal, type JournalContext, type JournalInput } from '../../packages/domain/src/index';

// Plan T-16a: the server's posting rules (packages/domain) give the same verdict as the web app's (T-02) on the same
// vouchers and the real seed chart and calendar, so the API cannot disagree with what users see in the demo.
const ctx: PostingContext = { accounts: initialChartOfAccounts, periods: initialFiscalPeriods, rates: initialCurrencyRates, baseCurrency: 'OMR' };
const domainCtx: JournalContext = {
  baseCurrency: 'OMR',
  decimals: Object.fromEntries(['OMR', 'USD', 'AED', 'EUR', 'SAR'].map(c => [c, currencyDecimals(c)])),
  accounts: initialChartOfAccounts.map(a => ({ code: a.code, name: a.name, isActive: a.isActive, isPosting: childCodes(initialChartOfAccounts, a.code).length === 0, childCodes: childCodes(initialChartOfAccounts, a.code) })),
  periods: initialFiscalPeriods.map(p => ({ code: p.periodCode, startsOn: p.startDate, endsOn: p.endDate, gl: p.glStatus, ap: p.apStatus, ar: p.arStatus })),
  rates: Object.fromEntries(initialCurrencyRates.filter(r => !r.isBaseCurrency).map(r => [r.currencyCode, String(r.inverseRate)]))
};

const leaves = initialChartOfAccounts.filter(a => a.isActive && childCodes(initialChartOfAccounts, a.code).length === 0);
const header = initialChartOfAccounts.find(a => childCodes(initialChartOfAccounts, a.code).length > 0)!;
const inactive = initialChartOfAccounts.find(a => !a.isActive && childCodes(initialChartOfAccounts, a.code).length === 0);
const [a, b] = [leaves[0]!.code, leaves[1]!.code];

type L = { code: string; dr?: string; cr?: string; currency?: string; rate?: string };
const scenario = (name: string, lines: L[], over: Partial<JournalInput> = {}) => ({ name, lines, over });

const scenarios = [
  scenario('balanced', [{ code: a, dr: '1000.500' }, { code: b, cr: '1000.500' }]),
  scenario('unbalanced by one baisa', [{ code: a, dr: '1000.501' }, { code: b, cr: '1000.500' }]),
  scenario('single line', [{ code: a, dr: '5.000' }]),
  scenario('negative amount', [{ code: a, dr: '-5.000' }, { code: b, cr: '5.000' }]),
  scenario('both sides', [{ code: a, dr: '5.000', cr: '5.000' }, { code: b, cr: '5.000' }]),
  scenario('header account', [{ code: header.code, dr: '5.000' }, { code: b, cr: '5.000' }]),
  scenario('unknown account', [{ code: 'NOPE', dr: '5.000' }, { code: b, cr: '5.000' }]),
  scenario('hard-closed period', [{ code: a, dr: '5.000' }, { code: b, cr: '5.000' }], { period: '2026-02', postingDate: '2026-02-10' }),
  scenario('date outside the period', [{ code: a, dr: '5.000' }, { code: b, cr: '5.000' }], { postingDate: '2026-04-02' }),
  scenario('open period (April)', [{ code: a, dr: '5.000' }, { code: b, cr: '5.000' }], { period: '2026-04', postingDate: '2026-04-02' }),
  scenario('unknown period', [{ code: a, dr: '5.000' }, { code: b, cr: '5.000' }], { period: '2030-01', postingDate: '2030-01-05' }),
  scenario('year-end in an unloaded year', [{ code: a, dr: '5.000' }, { code: b, cr: '5.000' }], { period: '2030-01', postingDate: '2030-01-05', voucherType: 'YEAR_END' }),
  scenario('foreign currency by the rate table', [{ code: a, dr: '100.00', currency: 'USD' }, { code: b, cr: '38.500' }]),
  scenario('foreign currency, supplied rate', [{ code: a, dr: '100.00', currency: 'USD', rate: '0.4' }, { code: b, cr: '40.000' }])
];
if (inactive) scenarios.push(scenario('inactive account', [{ code: inactive.code, dr: '5.000' }, { code: b, cr: '5.000' }]));

describe('journal posting rules: web and server agree', () => {
  it.each(scenarios)('$name', ({ lines, over }) => {
    const voucherType = (over.voucherType ?? 'JOURNAL') as NewJournalEntry['voucherType'];
    const period = over.period ?? '2026-03';
    const postingDate = over.postingDate ?? '2026-03-15';
    const web = prepareJournalEntry(
      {
        voucherDate: postingDate,
        postingDate,
        period,
        voucherType,
        reference: '',
        narration: '',
        currency: 'OMR',
        totalDebit: 0,
        totalCredit: 0,
        status: 'DRAFT',
        createdBy: 'test',
        lines: lines.map((l, i) => ({ id: `l${i}`, accountId: '', accountCode: l.code, accountName: '', debit: Number(l.dr ?? 0), credit: Number(l.cr ?? 0), currency: l.currency ?? 'OMR', exchangeRate: l.rate ? Number(l.rate) : 1, baseDebit: 0, baseCredit: 0, description: '' }))
      } as NewJournalEntry,
      ctx,
      { post: true }
    );
    const server = prepareJournal(
      { voucherType, period, postingDate, lines: lines.map(l => ({ accountCode: l.code, debit: l.dr ?? '0', credit: l.cr ?? '0', currency: l.currency, exchangeRate: l.rate })) },
      domainCtx,
      { post: true }
    );
    expect(server.ok).toBe(web.ok);
    if (web.ok === true && server.ok === true) {
      expect(Number(server.totalDebit)).toBeCloseTo(web.entry.totalDebit, 3);
      expect(Number(server.totalCredit)).toBeCloseTo(web.entry.totalCredit, 3);
      expect(server.lines.map(l => Number(l.baseDebit))).toEqual(web.entry.lines.map(l => l.baseDebit));
    }
    if (web.ok === false && server.ok === false) {
      // Same rule fired first (the messages are worded the same up to the amounts).
      expect(server.errors[0]!.replace(/\d[\d.,]*/g, '#').slice(0, 40)).toBe(web.errors[0]!.replace(/\d[\d.,]*/g, '#').slice(0, 40));
    }
  });
});
