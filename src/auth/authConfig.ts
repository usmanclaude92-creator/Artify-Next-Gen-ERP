// Authentication mode. Demo mode (the default) has no sign-in: the top-bar persona switcher is a cosmetic demo and
// grants nothing. Real mode (Supabase Auth) needs all of the variables below and fails closed: a half-configured
// deployment shows an error screen; it never falls back to demo mode.
//
//   VITE_AUTH_MODE=supabase
//   VITE_SUPABASE_URL=https://<project>.supabase.co   (public project URL)
//   VITE_SUPABASE_ANON_KEY=<anon or publishable key>  (public by design; a service-role key is refused)
//   VITE_API_BASE_URL=https://<api>                   (the AFE API decides what a signed-in user may do)
//   VITE_AUTH_REQUIRE_MFA=false                       (optional; only for a development API with REQUIRE_MFA=false)
//
// Enabling it also needs the Supabase and API origins in the CSP connect-src in vercel.json (docs/security/authentication.md).

export type AuthConfig =
  | { mode: 'demo' }
  | { mode: 'supabase'; supabaseUrl: string; anonKey: string; apiBaseUrl: string; requireMfa: boolean }
  | { mode: 'misconfigured'; reason: string };

const isSecureOrLocal = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch {
    return false;
  }
};

/** The `role` claim of a JWT-shaped key, or undefined when it cannot be read. Used only to refuse a service-role key. */
export const keyRole = (key: string): string | undefined => {
  try {
    const payload = key.split('.')[1];
    if (!payload) return undefined;
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    return (JSON.parse(json) as { role?: string }).role;
  } catch {
    return undefined;
  }
};

export const getAuthConfig = (env: Record<string, string | undefined> = import.meta.env): AuthConfig => {
  const mode = env.VITE_AUTH_MODE?.trim();
  if (!mode || mode === 'demo') return { mode: 'demo' };
  if (mode !== 'supabase') return { mode: 'misconfigured', reason: 'VITE_AUTH_MODE must be "demo" or "supabase".' };

  const supabaseUrl = env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '');
  const anonKey = env.VITE_SUPABASE_ANON_KEY?.trim();
  const apiBaseUrl = env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '');
  if (!supabaseUrl || !isSecureOrLocal(supabaseUrl)) return { mode: 'misconfigured', reason: 'VITE_SUPABASE_URL must be an https URL.' };
  if (!anonKey) return { mode: 'misconfigured', reason: 'VITE_SUPABASE_ANON_KEY is missing.' };
  if (keyRole(anonKey) === 'service_role') return { mode: 'misconfigured', reason: 'A service-role key must never be used in the browser.' };
  if (!apiBaseUrl || !isSecureOrLocal(apiBaseUrl)) return { mode: 'misconfigured', reason: 'VITE_API_BASE_URL must be an https URL: the API decides what a signed-in user may do.' };
  return { mode: 'supabase', supabaseUrl, anonKey, apiBaseUrl, requireMfa: env.VITE_AUTH_REQUIRE_MFA !== 'false' };
};
