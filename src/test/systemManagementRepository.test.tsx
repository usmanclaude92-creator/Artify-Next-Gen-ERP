import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { SystemManagementProvider, useSystemManagement } from '@/src/modules/system-management/services/systemManagementStore';
import {
  createHttpSystemManagementRepository,
  mapApiCompany,
  mockSystemManagementRepository,
  type ApiCompany,
  type SystemManagementRepository
} from '@/src/modules/system-management/services/systemManagementRepository';

// Plan T-13a: companies come from the API in http mode; demo mode is unchanged; API data is never stored in the browser.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = (code: string, status: ApiCompany['status'] = 'ACTIVE'): ApiCompany => ({
  id: `00000000-0000-4000-8000-0000000000${code.slice(-2)}`,
  code,
  name: `${code} Company`,
  country: 'Oman',
  baseCurrency: 'OMR',
  status,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z'
});

const Probe: React.FC = () => {
  const { companies, companyDataStatus } = useSystemManagement();
  return (
    <div>
      <span data-testid="status">{companyDataStatus}</span>
      <span data-testid="codes">{companies.map(c => c.code).join(',')}</span>
    </div>
  );
};
const show = (repository?: SystemManagementRepository) =>
  render(
    <SystemManagementProvider repository={repository}>
      <Probe />
    </SystemManagementProvider>
  );

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('mapApiCompany', () => {
  it('maps the API fields and leaves every other field empty, not invented', () => {
    const c = mapApiCompany(api('HOLD-01'));
    expect(c).toMatchObject({ code: 'HOLD-01', legalName: 'HOLD-01 Company', tradingName: 'HOLD-01 Company', country: 'Oman', currency: 'OMR', status: 'Active' });
    expect([c.registrationNumber, c.taxNumber, c.address, c.phone, c.email, c.website, c.fiscalYearStart, c.timeZone]).toEqual(['', '', '', '', '', '', '', '']);
  });
  it('maps each status', () => {
    expect(mapApiCompany(api('A-1', 'SUSPENDED')).status).toBe('Suspended');
    expect(mapApiCompany(api('A-2', 'CLOSED')).status).toBe('Archived');
  });
});

describe('demo mode (default)', () => {
  it('keeps the seed companies and the browser storage exactly as before', async () => {
    expect(mockSystemManagementRepository.kind).toBe('mock');
    show();
    expect(screen.getByTestId('status').textContent).toBe('ready');
    expect(screen.getByTestId('codes').textContent).not.toBe('');
    await waitFor(() => expect(localStorage.getItem('artify_sm_companies')).toBeTruthy());
  });
});

describe('API mode', () => {
  it('starts empty and loading, then shows the API companies without writing them to browser storage', async () => {
    let resolve!: (v: ReturnType<typeof mapApiCompany>[]) => void;
    const repo: SystemManagementRepository = { kind: 'http', loadCompanies: () => new Promise(r => (resolve = r)) };
    show(repo);
    expect(screen.getByTestId('status').textContent).toBe('loading');
    expect(screen.getByTestId('codes').textContent).toBe('');
    resolve([mapApiCompany(api('API-01')), mapApiCompany(api('API-02'))]);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    expect(screen.getByTestId('codes').textContent).toBe('API-01,API-02');
    expect(localStorage.getItem('artify_sm_companies')).toBeNull();
  });

  it('shows an error state and no companies when the API fails', async () => {
    show({ kind: 'http', loadCompanies: () => Promise.reject(new Error('down')) });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('error'));
    expect(screen.getByTestId('codes').textContent).toBe('');
  });

  it('follows the page cursor until the API has no more pages', async () => {
    const pages = [
      { data: [api('P-01')], page: { limit: 100, nextCursor: 'c1' } },
      { data: [api('P-02')], page: { limit: 100, nextCursor: null } }
    ];
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => pages.shift() }));
    vi.stubGlobal('fetch', fetchMock);
    const list = await createHttpSystemManagementRepository('https://api.example.test').loadCompanies();
    expect(list?.map(c => c.code)).toEqual(['P-01', 'P-02']);
    const urls = fetchMock.mock.calls.map(call => String((call as unknown[])[0]));
    expect(urls[0]).toBe('https://api.example.test/v1/companies?limit=100');
    expect(urls[1]).toBe('https://api.example.test/v1/companies?limit=100&cursor=c1');
  });
});
