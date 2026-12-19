import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { HttpError, fetchJson, setAuthHooks } from '../services/dataSource';
import { createNeonAuthClient, createSupabaseAuthClient, type AuthClient, type SessionInfo } from './authClient';
import { getAuthConfig, type AuthConfig } from './authConfig';

// Real sign-in state for the whole app. In demo mode (the default) this does nothing: status is "demo", no calls are
// made and the persona switcher stays a cosmetic simulation. In real mode the AFE API is the authority: a valid
// Supabase sign-in is not enough, the API must also recognise the user (GET /v1/me) before any screen is shown.

export type AuthStatus = 'demo' | 'loading' | 'signed-out' | 'mfa' | 'authorizing' | 'signed-in' | 'denied' | 'misconfigured';

/** What the API says about the signed-in user (GET /v1/me). Display only: the API re-checks every action. */
export interface ServerProfile {
  user: { id: string; email: string; fullName: string; isTenantAdmin: boolean };
  companies: { id: string; code: string; name: string; roles: string[]; approvalLimit: string | null }[];
  activeCompanyId: string | null;
  permissions: string[];
  session: { mfa: boolean; expiresAt: string };
}

export interface AuthContextValue {
  status: AuthStatus;
  /** True when real sign-in is on (the persona switcher must then do nothing). */
  isRealAuth: boolean;
  email?: string;
  profile?: ServerProfile;
  /** A stable code for why access was refused or configuration failed; the screens translate it. */
  reason?: string;
  signIn(email: string, password: string): Promise<boolean>;
  verifyMfa(code: string): Promise<boolean>;
  signOut(): Promise<void>;
}

const demoValue: AuthContextValue = {
  status: 'demo',
  isRealAuth: false,
  signIn: async () => false,
  verifyMfa: async () => false,
  signOut: async () => undefined
};

const AuthContext = createContext<AuthContextValue>(demoValue);
export const useAuth = () => useContext(AuthContext);

interface AuthProviderProps {
  children: React.ReactNode;
  /** Tests inject a config and a fake client; the app passes nothing. */
  config?: AuthConfig;
  client?: AuthClient;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children, config: configProp, client: clientProp }) => {
  const config = useMemo(() => configProp ?? getAuthConfig(), [configProp]);
  const [status, setStatus] = useState<AuthStatus>(config.mode === 'demo' ? 'demo' : config.mode === 'misconfigured' ? 'misconfigured' : 'loading');
  const [email, setEmail] = useState<string>();
  const [profile, setProfile] = useState<ServerProfile>();
  const [reason, setReason] = useState<string | undefined>(config.mode === 'misconfigured' ? config.reason : undefined);
  const clientRef = useRef<AuthClient | null>(clientProp ?? null);
  const factorRef = useRef<string | null>(null);

  const signedOut = useCallback(() => {
    setProfile(undefined);
    setEmail(undefined);
    setReason(undefined);
    setStatus('signed-out');
  }, []);

  /** Decide what a Supabase session allows: second factor first, then ask the API who this is. */
  const settle = useCallback(
    async (session: SessionInfo | null) => {
      if (config.mode !== 'supabase' && config.mode !== 'neon') return;
      if (!session) return signedOut();
      setEmail(session.email);
      const client = clientRef.current!;
      if (config.requireMfa && session.aal !== 'aal2') {
        factorRef.current = await client.totpFactorId();
        if (!factorRef.current) {
          setReason('mfa_required');
          return setStatus('denied');
        }
        return setStatus('mfa');
      }
      setStatus('authorizing');
      try {
        setProfile(await fetchJson<ServerProfile>(`${config.apiBaseUrl}/v1/me`));
        setReason(undefined);
        setStatus('signed-in');
      } catch (error) {
        const code = error instanceof HttpError ? (error.status === 401 ? 'session_rejected' : (error.code ?? 'generic')) : 'generic';
        setProfile(undefined);
        setReason(code);
        setStatus('denied');
      }
    },
    [config, signedOut]
  );

  useEffect(() => {
    if (config.mode !== 'supabase' && config.mode !== 'neon') return;
    let cancelled = false;
    let unsubscribe = () => {};
    (async () => {
      try {
        const client = (clientRef.current ??= config.mode === 'neon' ? await createNeonAuthClient(config.neonAuthUrl) : await createSupabaseAuthClient(config.supabaseUrl, config.anonKey));
        if (cancelled) return;
        setAuthHooks({
          getAccessToken: async () => (await client.getSession())?.accessToken ?? null,
          onUnauthorized: () => {
            void client.signOut().finally(signedOut);
          }
        });
        unsubscribe = client.onChange(session => {
          // A sign-out elsewhere (or a failed refresh) must close this tab too; other changes re-run the checks.
          if (!session) signedOut();
        });
        await settle(await client.getSession());
      } catch {
        if (!cancelled) {
          setReason('generic');
          setStatus('denied');
        }
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe();
      setAuthHooks({ getAccessToken: null, onUnauthorized: null });
    };
  }, [config, settle, signedOut]);

  const signIn = useCallback(
    async (emailInput: string, password: string) => {
      const client = clientRef.current;
      if (!client) return false;
      try {
        await client.signInWithPassword(emailInput, password);
      } catch {
        return false; // the screen shows one generic message, so it cannot be used to find out which emails exist
      }
      await settle(await client.getSession());
      return true;
    },
    [settle]
  );

  const verifyMfa = useCallback(
    async (code: string) => {
      const client = clientRef.current;
      if (!client || !factorRef.current) return false;
      try {
        await client.verifyTotp(factorRef.current, code);
      } catch {
        return false;
      }
      await settle(await client.getSession());
      return true;
    },
    [settle]
  );

  const signOut = useCallback(async () => {
    try {
      await clientRef.current?.signOut();
    } finally {
      signedOut();
    }
  }, [signedOut]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, isRealAuth: config.mode !== 'demo', email, profile, reason, signIn, verifyMfa, signOut }),
    [status, config.mode, email, profile, reason, signIn, verifyMfa, signOut]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
