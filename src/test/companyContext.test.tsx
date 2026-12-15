import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '@/src/App';
import { ThemeProvider } from '@/src/context/ThemeContext';
import { LocaleProvider } from '@/src/i18n/LocaleContext';
import { AuthProvider, type ServerProfile } from '@/src/auth/AuthContext';
import type { AuthClient, SessionInfo } from '@/src/auth/authClient';
import { FinanceProvider, useFinanceStore } from '@/src/modules/finance/services/financeStore';
import { FINANCE_SEED, createHttpFinanceRepository, type FinanceRepository, type FinanceSnapshot } from '@/src/modules/finance/services/financeRepository';
import { scopeHeaders } from '@/src/services/dataSource';

// Plan T-08: the selected company scopes what a module loads and what the API is asked for, and a switch never shows
// one company's records under another.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** An empty answer that fits every finance list route of the API (accounts, periods, journals). */
const EMPTY_LEDGER_PAGE = { data: [], page: { limit: 100, nextCursor: null } };
const snapshotFor = (tag: string): FinanceSnapshot => ({ ...structuredClone(FINANCE_SEED), journalEntries: [{ ...FINANCE_SEED.journalEntries[0]!, id: `je-${tag}`, voucherNumber: `JV-${tag}` }] });

const Probe: React.FC = () => {
  const { journalEntries, dataStatus } = useFinanceStore();
  return (
    <div>
      <span data-testid="status">{dataStatus}</span>
      <span data-testid="vouchers">{journalEntries.map(j => j.voucherNumber).join(',')}</span>
    </div>
  );
};

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => (resolve = r));
  return { promise, resolve };
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('scopeHeaders and the http Finance repository', () => {
  it('sends X-Company-Id only when a company is given', async () => {
    expect(scopeHeaders()).toEqual({});
    expect(scopeHeaders({ companyId: 'c-1' })).toEqual({ 'X-Company-Id': 'c-1' });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(EMPTY_LEDGER_PAGE), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await createHttpFinanceRepository('https://api.test').load({ companyId: 'company-A' });
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    for (const call of fetchMock.mock.calls as unknown as [string, RequestInit][]) expect((call[1].headers as Record<string, string>)['X-Company-Id']).toBe('company-A');
  });
});

describe('Finance follows the active company', () => {
  const repo = (calls: (string | undefined)[], pending?: Record<string, ReturnType<typeof deferred<FinanceSnapshot>>>): FinanceRepository => ({
    kind: 'http',
    load: async scope => {
      calls.push(scope?.companyId);
      return pending?.[scope!.companyId!] ? pending[scope!.companyId!]!.promise : snapshotFor(scope!.companyId!);
    }
  });

  it('loads for the company, then reloads for the next one and never shows the old records under the new company', async () => {
    const calls: (string | undefined)[] = [];
    const pendingB = deferred<FinanceSnapshot>();
    const repository = repo(calls, { B: pendingB });
    const { rerender } = render(
      <FinanceProvider companyId="A" repository={repository}>
        <Probe />
      </FinanceProvider>
    );
    await waitFor(() => expect(screen.getByTestId('vouchers').textContent).toBe('JV-A'));
    expect(screen.getByTestId('status').textContent).toBe('ready');

    rerender(
      <FinanceProvider companyId="B" repository={repository}>
        <Probe />
      </FinanceProvider>
    );
    // While company B loads, nothing of company A is visible.
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('loading'));
    expect(screen.getByTestId('vouchers').textContent).toBe('');
    await act(async () => pendingB.resolve(snapshotFor('B')));
    await waitFor(() => expect(screen.getByTestId('vouchers').textContent).toBe('JV-B'));
    expect(calls).toEqual(['A', 'B']);
  });

  it('ignores a slow answer for the company the user has already left', async () => {
    const calls: (string | undefined)[] = [];
    const slowA = deferred<FinanceSnapshot>();
    const repository = repo(calls, { A: slowA });
    const { rerender } = render(
      <FinanceProvider companyId="A" repository={repository}>
        <Probe />
      </FinanceProvider>
    );
    rerender(
      <FinanceProvider companyId="B" repository={repository}>
        <Probe />
      </FinanceProvider>
    );
    await waitFor(() => expect(screen.getByTestId('vouchers').textContent).toBe('JV-B'));
    await act(async () => slowA.resolve(snapshotFor('A')));
    expect(screen.getByTestId('vouchers').textContent).toBe('JV-B');
  });
});

describe('company selector with real sign-in', () => {
  const profile: ServerProfile = {
    user: { id: 'u-1', email: 'z@example.test', fullName: 'Zaid Al-Habsi', isTenantAdmin: false },
    companies: [
      { id: 'uuid-hold', code: 'HOLD-01', name: 'Server Holding Co.', roles: ['finance_manager'], approvalLimit: '250000.000' },
      { id: 'uuid-ind', code: 'IND-02', name: 'Server Industries LLC', roles: ['viewer'], approvalLimit: null }
    ],
    activeCompanyId: null,
    permissions: [],
    session: { mfa: true, expiresAt: '2030-01-01T00:00:00.000Z' }
  };
  const session: SessionInfo = { accessToken: 'tok', expiresAt: 9999999999, userId: 'u-1', email: 'z@example.test', aal: 'aal2' };
  const client: AuthClient = {
    getSession: async () => session,
    signInWithPassword: async () => undefined,
    totpFactorId: async () => 'f',
    verifyTotp: async () => undefined,
    signOut: async () => undefined,
    onChange: () => () => undefined
  };
  beforeEach(() => localStorage.clear());

  it('offers only the server-granted companies and sends the chosen one to the API from the Finance module', async () => {
    vi.stubEnv('VITE_DATA_SOURCE', 'http');
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.test');
    const snapshotCalls: (string | null)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (url.endsWith('/v1/me')) return new Response(JSON.stringify(profile), { status: 200 });
        // One Finance load reads the chart, the periods and the journals (plan T-16a); count loads by the chart request.
        if (url.endsWith('/v1/finance/accounts')) snapshotCalls.push(headers['X-Company-Id'] ?? null);
        return new Response(JSON.stringify(EMPTY_LEDGER_PAGE), { status: 200 });
      })
    );
    window.history.replaceState(null, '', '/m/financial-accounting');
    render(
      <LocaleProvider>
        <ThemeProvider>
          <AuthProvider config={{ mode: 'supabase', supabaseUrl: 'https://p.supabase.test', anonKey: 'k', apiBaseUrl: 'https://api.test', requireMfa: true }} client={client}>
            <App />
          </AuthProvider>
        </ThemeProvider>
      </LocaleProvider>
    );
    await waitFor(() => expect(snapshotCalls).toEqual(['uuid-hold']), { timeout: 10000 });

    const companyButton = screen.getAllByText('Server Holding Co.')[0]!.closest('button')!;
    fireEvent.click(companyButton);
    expect(screen.queryByText('Artify Global Holding Co.')).toBeNull(); // the demo companies are not offered
    fireEvent.click(await screen.findByText('Server Industries LLC'));
    await waitFor(() => expect(snapshotCalls).toEqual(['uuid-hold', 'uuid-ind']), { timeout: 10000 });
  }, 30000);
});
