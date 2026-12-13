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

  it('http repository loads the snapshot endpoint', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(FINANCE_SEED), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const snap = await createHttpFinanceRepository('https://api.test/v1').load();
    expect(fetchMock).toHaveBeenCalledWith('https://api.test/v1/finance/snapshot', expect.anything());
    expect(snap.chartOfAccounts.length).toBe(FINANCE_SEED.chartOfAccounts.length);
  });

  it('store uses demo data immediately in mock mode', () => {
    expect(getFinanceRepository().kind).toBe('mock');
    render(<FinanceProvider><Probe /></FinanceProvider>);
    expect(screen.getByTestId('probe').textContent).toBe(`mock|ready|${FINANCE_SEED.chartOfAccounts.length}`);
  });

  it('store starts empty and fills from the API in http mode', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test/v1');
    const remote = { ...FINANCE_SEED, chartOfAccounts: FINANCE_SEED.chartOfAccounts.slice(0, 3) };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(remote), { status: 200 })));
    render(<FinanceProvider><Probe /></FinanceProvider>);
    expect(screen.getByTestId('probe').textContent).toBe('http|loading|0');
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('http|ready|3'));
  });

  it('store reports an error when the API fails', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test/v1');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })));
    render(<FinanceProvider><Probe /></FinanceProvider>);
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('http|error|0'));
  });
});
