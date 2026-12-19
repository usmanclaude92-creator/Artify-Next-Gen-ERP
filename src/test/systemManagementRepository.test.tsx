import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { SystemManagementProvider, useSystemManagement } from '@/src/modules/system-management/services/systemManagementStore';
import {
  createHttpSystemManagementRepository,
  mapApiAuditEntry,
  mapApiCompany,
  mapApiPeriods,
  mapApiUser,
  type ApiPeriod,
  type ApiUser,
  mockSystemManagementRepository,
  type ApiAuditEntry,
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
  const { companies, companyDataStatus, auditTrail, auditDataStatus } = useSystemManagement();
  return (
    <div>
      <span data-testid="status">{companyDataStatus}</span>
      <span data-testid="codes">{companies.map(c => c.code).join(',')}</span>
      <span data-testid="audit-status">{auditDataStatus}</span>
      <span data-testid="audit">{auditTrail.map(a => a.id).join(',')}</span>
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
    const repo: SystemManagementRepository = { kind: 'http', loadCompanies: () => new Promise(r => (resolve = r)), loadAuditTrail: async () => [], loadUsers: async () => [], loadFiscal: async () => null };
    show(repo);
    expect(screen.getByTestId('status').textContent).toBe('loading');
    expect(screen.getByTestId('codes').textContent).toBe('');
    resolve([mapApiCompany(api('API-01')), mapApiCompany(api('API-02'))]);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('ready'));
    expect(screen.getByTestId('codes').textContent).toBe('API-01,API-02');
    expect(localStorage.getItem('artify_sm_companies')).toBeNull();
  });

  it('shows an error state and no companies when the API fails', async () => {
    show({ kind: 'http', loadCompanies: () => Promise.reject(new Error('down')), loadAuditTrail: () => Promise.reject(new Error('down')), loadUsers: async () => [], loadFiscal: async () => null });
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('error'));
    expect(screen.getByTestId('codes').textContent).toBe('');
    await waitFor(() => expect(screen.getByTestId('audit-status').textContent).toBe('error'));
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

const entry = (id: number, action = 'UPDATE'): ApiAuditEntry => ({ id, at: '2026-03-01T10:00:00.000Z', actor: 'Nasser (CFO)', entity: 'company', entityId: 'c-1', action, companyId: 'c-1', before: { name: 'A' }, after: { name: 'B' }, requestId: 'req-9' });

describe('audit trail (T-13c)', () => {
  it('maps an API row without inventing an IP address, user agent, user id, role or module', () => {
    const e = mapApiAuditEntry(entry(7));
    expect(e).toMatchObject({ id: 'api-7', userName: 'Nasser (CFO)', action: 'UPDATE', entity: 'company', recordId: 'c-1', result: 'SUCCESS', previousValue: '{"name":"A"}', newValue: '{"name":"B"}' });
    expect([e.ipAddress, e.userAgent, e.userId, e.userRole, e.module]).toEqual(['', '', '', '', '']);
    expect(e.details).toContain('req-9');
  });
  it('shows an action the screen has no word for as CONFIG_CHANGE and keeps the original word', () => {
    const e = mapApiAuditEntry(entry(8, 'POST_JOURNAL'));
    expect(e.action).toBe('CONFIG_CHANGE');
    expect(e.details).toContain('POST_JOURNAL');
  });
  it('loads the audit rows in API mode, sends the active company, and never stores them in the browser', async () => {
    const loadAuditTrail = vi.fn(async () => [mapApiAuditEntry(entry(2)), mapApiAuditEntry(entry(1))]);
    render(
      <SystemManagementProvider companyId="company-1" repository={{ kind: 'http', loadCompanies: async () => [], loadAuditTrail, loadUsers: async () => [], loadFiscal: async () => null }}>
        <Probe />
      </SystemManagementProvider>
    );
    await waitFor(() => expect(screen.getByTestId('audit-status').textContent).toBe('ready'));
    expect(screen.getByTestId('audit').textContent).toBe('api-2,api-1');
    expect(loadAuditTrail).toHaveBeenCalledWith({ companyId: 'company-1' });
    expect(localStorage.getItem('artify_sm_audit_trail')).toBeNull();
  });
  it('follows the cursor and sends the company header', async () => {
    const pages = [
      { data: [entry(2)], page: { limit: 100, nextCursor: 'c' } },
      { data: [entry(1)], page: { limit: 100, nextCursor: null } }
    ];
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => pages.shift() }));
    vi.stubGlobal('fetch', fetchMock);
    const list = await createHttpSystemManagementRepository('https://api.example.test').loadAuditTrail({ companyId: 'co-1' });
    expect(list?.map(a => a.id)).toEqual(['api-2', 'api-1']);
    const first = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(first[0]).toBe('https://api.example.test/v1/audit-log?limit=100');
    expect(first[1].headers['X-Company-Id']).toBe('co-1');
  });
  it('demo mode keeps its own audit seed', async () => {
    show();
    expect(screen.getByTestId('audit-status').textContent).toBe('ready');
    expect(screen.getByTestId('audit').textContent).not.toBe('');
  });
});

describe('users and fiscal periods (read only)', () => {
  const user: ApiUser = {
    id: 'u-1', email: 'nasser@demo.test', fullName: 'Nasser', status: 'LOCKED', isTenantAdmin: true, createdAt: '2026-01-01T00:00:00.000Z',
    memberships: [{ companyId: 'c-1', companyCode: 'C1', roles: ['CFO', 'APPROVER'], approvalLimit: '1000.000' }, { companyId: 'c-2', companyCode: 'C2', roles: [], approvalLimit: null }]
  };
  it('maps one row per company membership without inventing fields', () => {
    const rows = mapApiUser(user);
    expect(rows.map(r => r.id)).toEqual(['u-1:c-1', 'u-1:c-2']);
    expect(rows[0]).toMatchObject({ username: 'nasser', roleName: 'CFO, APPROVER', roleId: 'CFO', status: 'Locked', companyName: 'C1', mobile: '', mfaEnabled: false });
  });
  const period = (no: number, status: ApiPeriod['status']): ApiPeriod => ({ id: `p${no}`, code: `2026-${String(no).padStart(2, '0')}`, fiscalYear: 2026, periodNo: no, startsOn: `2026-${String(no).padStart(2, '0')}-01`, endsOn: `2026-${String(no).padStart(2, '0')}-28`, status, statusChangedAt: null, statusNote: null });
  it('maps periods to fiscal years and posting periods', () => {
    const { fiscalYears, postingPeriods } = mapApiPeriods([period(2, 'OPEN'), period(1, 'LOCKED')], { id: 'c-1', code: 'C1' }, '2026-02-10');
    expect(fiscalYears).toHaveLength(1);
    expect(fiscalYears[0]).toMatchObject({ yearCode: 'FY2026', status: 'Open', totalPeriods: 2, openPeriodsCount: 1, isCurrent: true, startDate: '2026-01-01', endDate: '2026-02-28' });
    expect(postingPeriods.map(p => p.periodNumber)).toEqual([1, 2]);
    expect(postingPeriods[0]).toMatchObject({ overallStatus: 'Locked', fiscalYearId: 'c-1:FY2026' });
    expect(postingPeriods[0].subLedgers.ap).toBe('Locked');
  });
});
