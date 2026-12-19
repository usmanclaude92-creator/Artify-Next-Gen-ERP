// The browser-side sign-in client. AuthClient is the seam: the Supabase adapter below is the only code that talks to
// Supabase Auth, and tests inject a fake. Tokens are held by the library (localStorage key artify_auth_session) and
// refreshed by it; this app never reads or stores a password.

export type AssuranceLevel = 'aal1' | 'aal2';

export interface SessionInfo {
  accessToken: string;
  /** Seconds since the epoch. */
  expiresAt: number;
  userId: string;
  email: string;
  /** aal2 means a second factor was verified in this session. */
  aal: AssuranceLevel;
}

export interface AuthClient {
  getSession(): Promise<SessionInfo | null>;
  /** Throws when the details are wrong; the message is never shown to the user as-is. */
  signInWithPassword(email: string, password: string): Promise<void>;
  /** The id of the user's verified TOTP factor, or null when none is enrolled. */
  totpFactorId(): Promise<string | null>;
  verifyTotp(factorId: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  /** Called when the session appears, is refreshed or disappears (another tab, expiry, refresh failure). */
  onChange(listener: (session: SessionInfo | null) => void): () => void;
}

export async function createSupabaseAuthClient(url: string, anonKey: string): Promise<AuthClient> {
  // Loaded on demand so demo mode (and the first page load) never pays for it.
  const { GoTrueClient } = await import('@supabase/auth-js');
  const gotrue = new GoTrueClient({
    url: `${url}/auth/v1`,
    headers: { apikey: anonKey },
    storageKey: 'artify_auth_session',
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false
  });

  const toInfo = async (session: { access_token: string; expires_at?: number; user: { id: string; email?: string } } | null): Promise<SessionInfo | null> => {
    if (!session) return null;
    const { data } = await gotrue.mfa.getAuthenticatorAssuranceLevel();
    return {
      accessToken: session.access_token,
      expiresAt: session.expires_at ?? 0,
      userId: session.user.id,
      email: session.user.email ?? '',
      aal: data?.currentLevel === 'aal2' ? 'aal2' : 'aal1'
    };
  };

  return {
    getSession: async () => toInfo((await gotrue.getSession()).data.session),
    signInWithPassword: async (email, password) => {
      const { error } = await gotrue.signInWithPassword({ email, password });
      if (error) throw new Error(error.message);
    },
    totpFactorId: async () => {
      const { data } = await gotrue.mfa.listFactors();
      return data?.totp?.[0]?.id ?? null;
    },
    verifyTotp: async (factorId, code) => {
      const { error } = await gotrue.mfa.challengeAndVerify({ factorId, code });
      if (error) throw new Error(error.message);
    },
    signOut: async () => {
      await gotrue.signOut();
    },
    onChange: listener => {
      const { data } = gotrue.onAuthStateChange(async (_event, session) => listener(await toInfo(session)));
      return () => data.subscription.unsubscribe();
    }
  };
}

/**
 * Neon Auth (managed Better Auth) client. Email and password only: Neon Auth has no second factor yet, so the API of a
 * deployment that uses it runs with REQUIRE_MFA=false (development) until that changes. The API receives the short-lived
 * EdDSA JWT from `token()`; the session itself lives in Neon Auth's own cookie, never in this app.
 */
export async function createNeonAuthClient(url: string): Promise<AuthClient> {
  const { createAuthClient } = await import('@neon/auth');
  const auth = createAuthClient(url);
  const listeners = new Set<(session: SessionInfo | null) => void>();
  let cached: SessionInfo | null = null;

  const decode = (jwt: string): { exp?: number; sub?: string; email?: string } => {
    try {
      return JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    } catch {
      return {};
    }
  };

  const load = async (): Promise<SessionInfo | null> => {
    const now = Math.floor(Date.now() / 1000);
    if (cached && cached.expiresAt - 60 > now) return cached;
    let jwt: string | undefined;
    try {
      // With no signed-in session Neon Auth answers 401; that simply means "signed out".
      const { data } = await auth.token();
      jwt = data?.token;
    } catch {
      jwt = undefined;
    }
    if (!jwt) {
      cached = null;
      return null;
    }
    const claims = decode(jwt);
    cached = { accessToken: jwt, expiresAt: claims.exp ?? now + 600, userId: claims.sub ?? '', email: claims.email ?? '', aal: 'aal1' };
    return cached;
  };
  const emit = (session: SessionInfo | null) => listeners.forEach(l => l(session));

  return {
    getSession: load,
    signInWithPassword: async (email, password) => {
      const { error } = await auth.signIn.email({ email, password });
      if (error) throw new Error(error.message ?? 'sign-in failed');
      cached = null;
    },
    totpFactorId: async () => null,
    verifyTotp: async () => {
      throw new Error('Neon Auth has no second factor');
    },
    signOut: async () => {
      cached = null;
      await auth.signOut();
      emit(null);
    },
    onChange: listener => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    }
  };
}
