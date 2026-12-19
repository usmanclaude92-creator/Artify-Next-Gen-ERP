import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '@/src/App';
import { ThemeProvider } from '@/src/context/ThemeContext';
import { LocaleProvider } from '@/src/i18n/LocaleContext';
import { AuthProvider, type ServerProfile } from '@/src/auth/AuthContext';
import type { AuthClient, SessionInfo } from '@/src/auth/authClient';
import { getAuthConfig, keyRole, type AuthConfig } from '@/src/auth/authConfig';
import { fetchJson } from '@/src/services/dataSource';
import { MESSAGES } from '@/src/i18n/messages';

// Plan T-07: real sign-in is opt-in (Supabase Auth through a fake client here, no network), the API decides what a user
// may do, and the demo persona switcher stays a separate, permission-free simulation.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SERVICE_KEY = `x.${btoa(JSON.stringify({ role: 'service_role' }))}.y`;
const ANON_KEY = `x.${btoa(JSON.stringify({ role: 'anon' }))}.y`;
const base = { VITE_AUTH_MODE: 'supabase', VITE_SUPABASE_URL: 'https://p.supabase.test', VITE_SUPABASE_ANON_KEY: ANON_KEY, VITE_API_BASE_URL: 'https://api.test' };

describe('getAuthConfig', () => {
  it('defaults to demo mode', () => {
    expect(getAuthConfig({})).toEqual({ mode: 'demo' });
    expect(getAuthConfig({ VITE_AUTH_MODE: 'demo' })).toEqual({ mode: 'demo' });
  });

  it('accepts a complete Supabase configuration', () => {
    expect(getAuthConfig(base)).toEqual({ mode: 'supabase', supabaseUrl: 'https://p.supabase.test', anonKey: ANON_KEY, apiBaseUrl: 'https://api.test', requireMfa: true });
    expect(getAuthConfig({ ...base, VITE_AUTH_REQUIRE_MFA: 'false' })).toMatchObject({ requireMfa: false });
  });

  it.each([
    ['unknown mode', { ...base, VITE_AUTH_MODE: 'magic' }],
    ['missing project URL', { ...base, VITE_SUPABASE_URL: '' }],
    ['plain http project URL', { ...base, VITE_SUPABASE_URL: 'http://p.supabase.test' }],
    ['missing key', { ...base, VITE_SUPABASE_ANON_KEY: '' }],
    ['service-role key', { ...base, VITE_SUPABASE_ANON_KEY: SERVICE_KEY }],
    ['missing API', { ...base, VITE_API_BASE_URL: '' }],
    ['plain http API', { ...base, VITE_API_BASE_URL: 'http://api.test' }]
  ])('fails closed on %s instead of falling back to demo mode', (_name, env) => {
    expect(getAuthConfig(env).mode).toBe('misconfigured');
  });

  it('allows plain http only for localhost', () => {
    expect(getAuthConfig({ ...base, VITE_SUPABASE_URL: 'http://localhost:54321', VITE_API_BASE_URL: 'http://127.0.0.1:3001' }).mode).toBe('supabase');
    expect(keyRole(SERVICE_KEY)).toBe('service_role');
    expect(keyRole('not-a-jwt')).toBeUndefined();
  });
});

const profile: ServerProfile = {
  user: { id: 'u-1', email: 'zaid@example.test', fullName: 'Zaid Al-Habsi', isTenantAdmin: false },
  companies: [{ id: 'c-1', code: 'HOLD-01', name: 'Holding', roles: ['finance_manager'], approvalLimit: '250000.000' }],
  activeCompanyId: null,
  permissions: [],
  session: { mfa: true, expiresAt: '2030-01-01T00:00:00.000Z' }
};
const session = (aal: 'aal1' | 'aal2' = 'aal2'): SessionInfo => ({ accessToken: 'tok-123', expiresAt: 9999999999, userId: 'u-1', email: 'zaid@example.test', aal });

function fakeClient(opts: { initial?: SessionInfo | null; goodPassword?: string; factor?: string | null; goodCode?: string; afterPassword?: SessionInfo } = {}) {
  let current = opts.initial ?? null;
  const listeners = new Set<(s: SessionInfo | null) => void>();
  const client: AuthClient & { signedOut: number } = {
    signedOut: 0,
    getSession: async () => current,
    signInWithPassword: vi.fn(async (_email: string, password: string) => {
      if (password !== (opts.goodPassword ?? 'right-password')) throw new Error('Invalid login credentials for that email');
      current = opts.afterPassword ?? session('aal2');
    }),
    totpFactorId: async () => (opts.factor === undefined ? 'factor-1' : opts.factor),
    verifyTotp: vi.fn(async (_factor: string, code: string) => {
      if (code !== (opts.goodCode ?? '123456')) throw new Error('bad code');
      current = session('aal2');
    }),
    signOut: async () => {
      client.signedOut++;
      current = null;
    },
    onChange: l => {
      listeners.add(l);
      return () => listeners.delete(l);
    }
  };
  return Object.assign(client, { emit: (s: SessionInfo | null) => listeners.forEach(l => l(s)) });
}

const mockApi = (handler: (headers: Record<string, string>) => { status: number; body: unknown }) => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const { status, body } = handler((init?.headers ?? {}) as Record<string, string>);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const config = (extra: Partial<Extract<AuthConfig, { mode: 'supabase' }>> = {}): AuthConfig => ({ mode: 'supabase', supabaseUrl: 'https://p.supabase.test', anonKey: ANON_KEY, apiBaseUrl: 'https://api.test', requireMfa: true, ...extra });

const mount = (cfg: AuthConfig | undefined, client?: AuthClient) => {
  window.history.replaceState(null, '', '/');
  return render(
    <LocaleProvider>
      <ThemeProvider>
        <AuthProvider config={cfg} client={client}>
          <App />
        </AuthProvider>
      </ThemeProvider>
    </LocaleProvider>
  );
};
const signInAs = async (password = 'right-password') => {
  fireEvent.change(await screen.findByLabelText(/^Email/), { target: { value: 'zaid@example.test' } });
  fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: password } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  });
};
/** The user menu is the last menu button in the top bar (after company, branch, notifications and approvals). */
const userMenuButton = () => Array.from(document.querySelectorAll('header button[aria-haspopup="true"]')).at(-1) as HTMLElement;
const dashboard = () => screen.queryByRole('heading', { name: /Executive Directorate Dashboard/ });

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('neon auth configuration', () => {
  const neon = { VITE_AUTH_MODE: 'neon', VITE_NEON_AUTH_URL: 'https://auth.neon.test/neondb/auth/', VITE_API_BASE_URL: 'https://api.test' };
  it('reads the Neon Auth settings and needs no second factor', () => {
    expect(getAuthConfig(neon)).toEqual({ mode: 'neon', neonAuthUrl: 'https://auth.neon.test/neondb/auth', apiBaseUrl: 'https://api.test', requireMfa: false });
  });
  it.each([
    ['missing auth url', { ...neon, VITE_NEON_AUTH_URL: '' }],
    ['insecure auth url', { ...neon, VITE_NEON_AUTH_URL: 'http://auth.neon.test' }],
    ['missing api url', { ...neon, VITE_API_BASE_URL: '' }]
  ])('fails closed on %s', (_n, env) => {
    expect(getAuthConfig(env).mode).toBe('misconfigured');
  });
});

describe('demo mode (no real sign-in)', () => {
  it('shows the app with no sign-in screen and a persona switcher that is labelled as a simulation', async () => {
    const fetchMock = mockApi(() => ({ status: 200, body: {} }));
    mount({ mode: 'demo' });
    expect(await screen.findByRole('heading', { name: /Executive Directorate Dashboard/ }, { timeout: 10000 })).toBeTruthy();
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    fireEvent.click(userMenuButton());
    const menu = await screen.findAllByText(/Demo persona: a simulation/);
    expect(menu.length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  }, 20000);
});

describe('real sign-in', () => {
  it('shows only the sign-in form when signed out: no app, no API call', async () => {
    const fetchMock = mockApi(() => ({ status: 200, body: profile }));
    mount(config(), fakeClient());
    expect(await screen.findByRole('heading', { name: 'Sign in to AFE' })).toBeTruthy();
    expect(dashboard()).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signs in, asks the API who the user is with the bearer token, then shows the app with the server identity', async () => {
    const seen: Record<string, string>[] = [];
    mockApi(h => (seen.push(h), { status: 200, body: profile }));
    mount(config(), fakeClient());
    await signInAs();
    expect(await screen.findByRole('heading', { name: /Executive Directorate Dashboard/ }, { timeout: 10000 })).toBeTruthy();
    expect(seen[0]!.Authorization).toBe('Bearer tok-123');
    expect(screen.getAllByText('Zaid Al-Habsi').length).toBeGreaterThan(0);
  }, 20000);

  it('keeps demo persona switching out of real permissions: no switcher, and the role comes from the server', async () => {
    mockApi(() => ({ status: 200, body: profile }));
    mount(config(), fakeClient({ initial: session() }));
    await screen.findByRole('heading', { name: /Executive Directorate Dashboard/ }, { timeout: 10000 });
    fireEvent.click(userMenuButton());
    expect(screen.queryByText(/Switch Executive Role/)).toBeNull();
    expect(screen.queryByText(/Demo persona/)).toBeNull();
    expect(screen.queryByText(/Reset demo data/)).toBeNull();
    expect(screen.getByText(/Signed in as zaid@example.test/)).toBeTruthy();
    expect(screen.queryByText('Nasser Al-Harthy')).toBeNull();
  }, 20000);

  it('shows one generic message for a wrong password, whichever email was typed', async () => {
    mockApi(() => ({ status: 200, body: profile }));
    mount(config(), fakeClient());
    await signInAs('wrong');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(MESSAGES.en['auth.failed']);
    expect(alert.textContent).not.toMatch(/credentials|invalid login|not found|exists/i);
    expect(dashboard()).toBeNull();
    expect((screen.getByLabelText(/^Password/) as HTMLInputElement).value).toBe('');
  });

  it('asks for the second factor before contacting the API, and rejects a wrong code', async () => {
    const fetchMock = mockApi(() => ({ status: 200, body: profile }));
    mount(config(), fakeClient({ afterPassword: session('aal1') }));
    await signInAs();
    expect(await screen.findByRole('heading', { name: 'Two-step verification' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    const enter = async (code: string) => {
      fireEvent.change(screen.getByLabelText(/^Verification code/), { target: { value: code } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
      });
    };
    await enter('000000');
    expect((await screen.findByRole('alert')).textContent).toBe(MESSAGES.en['auth.mfaFailed']);
    expect(fetchMock).not.toHaveBeenCalled();
    await enter('123456');
    expect(await screen.findByRole('heading', { name: /Executive Directorate Dashboard/ }, { timeout: 10000 })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }, 20000);

  it('blocks a user with no second factor enrolled when one is required', async () => {
    const fetchMock = mockApi(() => ({ status: 200, body: profile }));
    mount(config(), fakeClient({ initial: session('aal1'), factor: null }));
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(MESSAGES.en['auth.denied.mfa_required']);
    expect(dashboard()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [403, 'unknown_user'],
    [403, 'account_disabled'],
    [403, 'unknown_tenant'],
    [401, 'invalid_token']
  ])('shows no app when the API answers %s %s', async (status, code) => {
    mockApi(() => ({ status, body: { code } }));
    mount(config(), fakeClient({ initial: session() }));
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeTruthy();
    expect(dashboard()).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('signs out of the server session and returns to the sign-in form', async () => {
    mockApi(() => ({ status: 403, body: { code: 'unknown_user' } }));
    const client = fakeClient({ initial: session() });
    mount(config(), client);
    const button = await screen.findByRole('button', { name: 'Sign out' }, { timeout: 5000 });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(await screen.findByRole('heading', { name: 'Sign in to AFE' })).toBeTruthy();
    expect(client.signedOut).toBeGreaterThan(0);
  }, 20000);

  it('closes the app when the session disappears elsewhere (another tab, expired refresh)', async () => {
    mockApi(() => ({ status: 200, body: profile }));
    const client = fakeClient({ initial: session() });
    mount(config(), client);
    await screen.findByRole('heading', { name: /Executive Directorate Dashboard/ }, { timeout: 10000 });
    await act(async () => client.emit(null));
    expect(await screen.findByRole('heading', { name: 'Sign in to AFE' })).toBeTruthy();
    expect(dashboard()).toBeNull();
  }, 20000);

  it('fails closed on a half-configured deployment: error screen, never the demo app', async () => {
    mount(getAuthConfig({ VITE_AUTH_MODE: 'supabase' }));
    expect(await screen.findByRole('heading', { name: 'Sign-in is not configured correctly' })).toBeTruthy();
    expect(dashboard()).toBeNull();
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
  });

  it('sends the token only while signed in', async () => {
    const seen: Record<string, string>[] = [];
    mockApi(h => (seen.push(h), { status: 200, body: profile }));
    const client = fakeClient({ initial: session() });
    mount(config(), client);
    await screen.findByRole('heading', { name: /Executive Directorate Dashboard/ }, { timeout: 10000 });
    await fetchJson('https://api.test/v1/anything');
    expect(seen.at(-1)!.Authorization).toBe('Bearer tok-123');
    cleanup();
    await fetchJson('https://api.test/v1/anything');
    expect(seen.at(-1)!.Authorization).toBeUndefined();
  }, 20000);
});

describe('authentication stays dormant until it is deliberately enabled', () => {
  it('defaults to demo mode with nothing configured', () => {
    expect(getAuthConfig({})).toEqual({ mode: 'demo' });
  });

  it('ships no auth variables: .env.example has them commented out and vercel.json allows only the Neon Auth and API origins', async () => {
    const { readFileSync } = await import('node:fs');
    const env = readFileSync('.env.example', 'utf8');
    const active = env.split('\n').filter(l => /^VITE_(AUTH|SUPABASE)/.test(l));
    expect(active).toEqual([]);
    const vercel = readFileSync('vercel.json', 'utf8');
    expect(vercel).not.toMatch(/supabase/i);
    expect(vercel).toMatch(/connect-src 'self' https:\/\/[a-z0-9.-]+\.neonauth\.[a-z0-9.-]+\.neon\.tech https:\/\/[a-z0-9.-]+\.compute\.[a-z0-9.-]+\.neon\.tech;/);
  });
});

describe('translations', () => {
  it('has an Arabic string for every sign-in message', () => {
    const keys = Object.keys(MESSAGES.en).filter(k => k.startsWith('auth.') || k.startsWith('top.signed') || k === 'top.signOut' || k === 'top.demoPersonaNote');
    expect(keys.length).toBeGreaterThan(20);
    for (const k of keys) expect((MESSAGES.ar as Record<string, string>)[k], k).toBeTruthy();
  });
});
