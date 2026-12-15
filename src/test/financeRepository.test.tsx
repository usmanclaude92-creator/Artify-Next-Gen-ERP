import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { getDataSourceConfig } from '@/src/services/dataSource';
import {
  FINANCE_SEED,
  createHttpFinanceRepository,
  getFinanceRepository,
  mockFinanceRepository
} from '@/src/modules/finance/services/financeRepository';
import { FinanceProvider, useFinanceStore } from '@/src/modules/finance/services/financeStore';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const Probe: React.FC = () => {
  const { dataSourceKind, dataStatus, chartOfAccounts } = useFinanceStore();
  return <p data-testid="probe">{`${dataSourceKind}|${dataStatus}|${chartOfAccounts.length}`}</p>;
};

// A small stand-in for the AFE API's finance routes (plan T-16a).
const apiJournal = (number: string, over: Record<string, unknown> = {}) => ({
  id: `id-${number}`,
  number,
  voucherType: 'GENERAL',
  status: 'POSTED',
  voucherDate: '2026-07-01',
  postingDate: '2026-07-01',
  periodCode: '2026-07',
  currency: 'OMR',
  totalDebit: '600.250',
  totalCredit: '600.250',
  reference: 'R',
  narration: 'N',
  reversalOf: null,
  reversedBy: null,
  createdByLabel: 'Zaid',
  postedByLabel: 'Zaid',
  postedAt: '2026-07-01T08:00:00.000Z',
  lines: [
    { lineNo: 1, accountId: 'a-1011', accountCode: '1011', accountName: 'Bank', currency: 'OMR', rate: '1', debit: '600.250', credit: '0.000', baseDebit: '600.250', baseCredit: '0.000', description: '' },
    { lineNo: 2, accountId: 'a-1011', accountCode: '1011', accountName: 'Bank', currency: 'OMR', rate: '1', debit: '0.000', credit: '600.250', baseDebit: '0.000', baseCredit: '600.250', description: '' }
  ],
  ...over
});
const account = (code: string, isPostable: boolean, parentCode: string | null) => ({
  id: `a-${code}`, code, name: code, nameAr: null, accountClass: 'ASSET', subClass: 'CURRENT_ASSET', parentCode, level: isPostable ? 2 : 1, isPostable,
  isReconcilable: false, isActive: true, currency: null, description: '', opening: '1000.000', debit: '600.250', credit: '100.000', balance: '1500.250'
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const apiStub = (opts: { refuse?: string[] } = {}) =>
  vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/v1/finance/accounts')) return json({ fiscalYear: 2026, data: [account('1000', false, null), account('1011', true, '1000')] });
    if (url.endsWith('/v1/finance/periods')) return json({ data: [{ id: 'p-7', code: '2026-07', fiscalYear: 2026, periodNo: 7, startsOn: '2026-07-01', endsOn: '2026-07-31', status: 'OPEN' }] });
    if (url.endsWith('/v1/finance/journals?limit=100')) return json({ data: [apiJournal('JV-2026-0045')], page: { limit: 100, nextCursor: 'next' } });
    if (url.endsWith('cursor=next')) return json({ data: [apiJournal('JV-2026-0044')], page: { limit: 100, nextCursor: null } });
    if (url.includes('/v1/finance/exchange-rates?on=')) return json({ data: [{ currency: 'USD', rateDate: '2026-11-30', rate: '0.38500000' }] });
    if (init?.method === 'POST' && url.includes('/v1/finance/periods/')) return json({ id: 'p-7', status: 'CLOSED' });
    if (init?.method === 'POST' && url.endsWith('/v1/finance/exchange-rates')) return json({ currency: 'USD', rate: '0.38500000' }, 201);
    if (init?.method === 'POST' && url.endsWith('/v1/finance/fiscal-years/2026/close')) return json({ journal: apiJournal('JV-2026-0050', { voucherType: 'YEAR_END' }), period: {} });
    if (init?.method === 'POST' && url.endsWith('/v1/finance/journals') && opts.refuse) {
      return json({ code: 'journal_refused', title: 'The journal was refused', errors: opts.refuse.map(message => ({ in: 'body', path: '', message })) }, 422);
    }
    if (init?.method === 'POST') return json(apiJournal(url.endsWith('/reverse') ? 'JV-2026-0046' : 'JV-2026-0045'), 201);
    return json({ code: 'not_found' }, 404);
  });

describe('data source config', () => {
  it('defaults to mock and needs both settings for http', () => {
    expect(getDataSourceConfig({} as ImportMetaEnv)).toEqual({ kind: 'mock' });
    expect(getDataSourceConfig({ VITE_DATA_SOURCE: 'http' } as ImportMetaEnv)).toEqual({ kind: 'mock' });
    expect(getDataSourceConfig({ VITE_DATA_SOURCE: 'http', VITE_API_BASE_URL: 'https://api.test/v1/' } as ImportMetaEnv)).toEqual({
      kind: 'http',
      apiBaseUrl: 'https://api.test/v1'
    });
  });
});

describe('finance repository', () => {
  it('mock repository returns an independent copy of the seed', async () => {
    const a = await mockFinanceRepository.load();
    a.chartOfAccounts.pop();
    const b = await mockFinanceRepository.load();
    expect(b.chartOfAccounts.length).toBe(FINANCE_SEED.chartOfAccounts.length);
  });

  it('http repository loads the general ledger from the API and keeps demo data for the other screens', async () => {
    const fetchMock = apiStub();
    vi.stubGlobal('fetch', fetchMock);
    const snap = await createHttpFinanceRepository('https://api.test').load({ companyId: 'co-1' });
    const urls = fetchMock.mock.calls.map(c => String(c[0]));
    expect(urls).toEqual(expect.arrayContaining(['https://api.test/v1/finance/accounts', 'https://api.test/v1/finance/periods', 'https://api.test/v1/finance/journals?limit=100']));
    expect(urls).toContain('https://api.test/v1/finance/journals?limit=100&cursor=next');
    for (const call of fetchMock.mock.calls) expect((call[1] as RequestInit).headers).toMatchObject({ 'X-Company-Id': 'co-1' });
    expect(snap.chartOfAccounts.map(a => [a.code, a.openingBalance, a.currentDebit, a.closingBalance])).toEqual([
      ['1000', 0, 0, 1500.25],
      ['1011', 1000, 600.25, 1500.25]
    ]);
    expect(snap.fiscalPeriods[0]).toMatchObject({ periodCode: '2026-07', periodName: 'July 2026', glStatus: 'OPEN' });
    expect(snap.journalEntries.map(j => j.voucherNumber)).toEqual(['JV-2026-0045', 'JV-2026-0044']);
    expect(snap.journalEntries[0]).toMatchObject({ totalDebit: 600.25, period: '2026-07', postedBy: 'Zaid', reversedBy: undefined });
    expect(snap.supplierInvoices).toEqual(FINANCE_SEED.supplierInvoices);
  });

  it('http repository sends journals as decimal strings with an idempotency key', async () => {
    const fetchMock = apiStub();
    vi.stubGlobal('fetch', fetchMock);
    const repo = createHttpFinanceRepository('https://api.test');
    const entry = await repo.ledger!.createJournal(
      { voucherType: 'GENERAL', voucherDate: '2026-07-01', postingDate: '2026-07-01', reference: 'R', narration: 'N', post: true, lines: [{ accountCode: '1011', debit: '600.25', credit: '0', description: '' }] },
      { companyId: 'co-1' }
    );
    expect(entry.voucherNumber).toBe('JV-2026-0045');
    const [url, init] = fetchMock.mock.calls.at(-1)! as [string, RequestInit];
    expect(url).toBe('https://api.test/v1/finance/journals');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-Company-Id': 'co-1', 'Idempotency-Key': expect.any(String) });
    expect(JSON.parse(String(init.body)).lines[0]).toMatchObject({ debit: '600.25', credit: '0' });
  });

  it('http repository closes periods, sets rates in base units per foreign unit and runs the year-end on the server (T-16b, T-16d)', async () => {
    const fetchMock = apiStub();
    vi.stubGlobal('fetch', fetchMock);
    const repo = createHttpFinanceRepository('https://api.test');
    const snap = await repo.load({ companyId: 'co-1' });
    expect(snap.currencyRates.find(r => r.currencyCode === 'USD')).toMatchObject({ inverseRate: 0.385, exchangeRateToBase: 2.5974, lastUpdated: '2026-11-30' });
    await repo.ledger!.changePeriodStatus('p-7', 'REOPEN', 'Late invoice', { companyId: 'co-1' });
    await repo.ledger!.setExchangeRate('USD', '0.38500000', '2026-12-15', { companyId: 'co-1' });
    const closing = await repo.ledger!.closeFiscalYear(2026, { companyId: 'co-1' });
    expect(closing).toMatchObject({ voucherNumber: 'JV-2026-0050', voucherType: 'YEAR_END' });
    const posts = fetchMock.mock.calls.filter(c => (c[1] as RequestInit)?.method === 'POST').map(c => [String(c[0]), JSON.parse(String((c[1] as RequestInit).body))]);
    expect(posts).toEqual([
      ['https://api.test/v1/finance/periods/p-7/reopen', { reason: 'Late invoice' }],
      ['https://api.test/v1/finance/exchange-rates', { currency: 'USD', rate: '0.38500000', rateDate: '2026-12-15' }],
      ['https://api.test/v1/finance/fiscal-years/2026/close', {}]
    ]);
  });

  it('store uses demo data immediately in mock mode', () => {
    expect(getFinanceRepository().kind).toBe('mock');
    render(<FinanceProvider><Probe /></FinanceProvider>);
    expect(screen.getByTestId('probe').textContent).toBe(`mock|ready|${FINANCE_SEED.chartOfAccounts.length}`);
  });

  it('store starts empty and fills from the API in http mode', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    vi.stubGlobal('fetch', apiStub());
    render(<FinanceProvider><Probe /></FinanceProvider>);
    expect(screen.getByTestId('probe').textContent).toBe('http|loading|0');
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('http|ready|2'));
  });

  it('store posts through the server in http mode, shows its refusals, and refuses posting from screens not on the server', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const fetchMock = apiStub({ refuse: ['The voucher is not balanced: debits 1.000 against credits 0.000 (difference 1.000)'] });
    vi.stubGlobal('fetch', fetchMock);
    let store: ReturnType<typeof useFinanceStore> | undefined;
    const Grab: React.FC = () => {
      store = useFinanceStore();
      return null;
    };
    render(<FinanceProvider companyId="co-1"><Grab /></FinanceProvider>);
    await waitFor(() => expect(store!.dataStatus).toBe('ready'));
    expect(store!.ledgerOnServer).toBe(true);
    const entry = store!.journalEntries[0]!;
    const result = await store!.createJournal({ ...entry, status: 'POSTED' });
    expect(result).toEqual({ ok: false, errors: ['The voucher is not balanced: debits 1.000 against credits 0.000 (difference 1.000)'] });
    const reversed = await store!.reverseJournal(entry.id, 'test');
    expect(reversed.ok).toBe(true);
    expect(fetchMock.mock.calls.some(c => String(c[0]) === `https://api.test/v1/finance/journals/${entry.id}/reverse`)).toBe(true);
    const local = store!.runDepreciationPosting();
    expect(local.ok).toBe(false);
    expect(store!.addJournalEntry({ ...entry, status: 'DRAFT' }).ok).toBe(false);
  });

  it('store reports an error when the API fails', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })));
    render(<FinanceProvider><Probe /></FinanceProvider>);
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('http|error|0'));
  });
});
