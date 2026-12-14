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
