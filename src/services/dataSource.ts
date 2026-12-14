// ==========================================
// Data source selection shared by module repositories.
// 'mock' serves the fictional demo data from each module's data/ folder.
// 'http' loads from the AFE API once it exists (Phase B of docs/DEVELOPMENT_PLAN.md).
// ==========================================

export type DataSourceKind = 'mock' | 'http';

export interface DataSourceConfig {
  kind: DataSourceKind;
  apiBaseUrl?: string;
}

export const getDataSourceConfig = (env: ImportMetaEnv = import.meta.env): DataSourceConfig => {
  const apiBaseUrl = env.VITE_API_BASE_URL?.replace(/\/+$/, '');
  if (env.VITE_DATA_SOURCE === 'http' && apiBaseUrl) return { kind: 'http', apiBaseUrl };
  return { kind: 'mock' };
};

/** Which company an API call acts for. The API only honours a company the signed-in user belongs to (X-Company-Id). */
export interface RepositoryScope {
  companyId?: string;
}
export const scopeHeaders = (scope?: RepositoryScope): Record<string, string> => (scope?.companyId ? { 'X-Company-Id': scope.companyId } : {});

/** An API call that came back with an error status; `code` is the problem+json `code` when the body has one. */
export class HttpError extends Error {
  constructor(public readonly status: number, public readonly code: string | undefined, url: string) {
    super(`Request to ${url} failed with ${status}`);
  }
}

// Set by the auth provider (src/auth) when real sign-in is on; both are unset in demo mode, so demo calls are unchanged.
let accessTokenProvider: (() => Promise<string | null>) | null = null;
let unauthorizedHandler: (() => void) | null = null;
export const setAuthHooks = (hooks: { getAccessToken: (() => Promise<string | null>) | null; onUnauthorized: (() => void) | null }) => {
  accessTokenProvider = hooks.getAccessToken;
  unauthorizedHandler = hooks.onUnauthorized;
};

/** GET a JSON resource from the API; throws an HttpError with the status on failure. Sends the signed-in user's token when there is one. */
export const fetchJson = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const token = accessTokenProvider ? await accessTokenProvider() : null;
  const res = await fetch(url, {
    ...init,
    headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers }
  });
  if (!res.ok) {
    if (res.status === 401) unauthorizedHandler?.();
    let code: string | undefined;
    try {
      code = ((await res.json()) as { code?: string }).code;
    } catch {
      /* the body is not JSON */
    }
    throw new HttpError(res.status, code, url);
  }
  return (await res.json()) as T;
};
