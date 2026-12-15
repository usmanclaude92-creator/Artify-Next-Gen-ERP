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

/** What an API error body (problem+json) says: `code`, a human `title` and `detail`, and one message per refused field or rule. */
export interface ProblemDetails {
  code?: string;
  title?: string;
  detail?: string;
  errors?: { message: string }[];
}

/** An API call that came back with an error status; `code` is the problem+json `code` when the body has one. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | undefined,
    url: string,
    public readonly problem: ProblemDetails = {}
  ) {
    super(`Request to ${url} failed with ${status}`);
  }

  /** The reasons to show the user: the API's own messages when it gave any, otherwise its title or detail. */
  get reasons(): string[] {
    const listed = (this.problem.errors ?? []).map(e => e.message).filter(Boolean);
    if (listed.length > 0) return listed;
    return [this.problem.detail || this.problem.title || this.message];
  }
}

// Set by the auth provider (src/auth) when real sign-in is on; both are unset in demo mode, so demo calls are unchanged.
let accessTokenProvider: (() => Promise<string | null>) | null = null;
let unauthorizedHandler: (() => void) | null = null;
export const setAuthHooks = (hooks: { getAccessToken: (() => Promise<string | null>) | null; onUnauthorized: (() => void) | null }) => {
  accessTokenProvider = hooks.getAccessToken;
  unauthorizedHandler = hooks.onUnauthorized;
};

/** Calls the API and returns its JSON (GET by default; pass method and body to send); throws an HttpError with the status on failure. Sends the signed-in user's token when there is one. */
export const fetchJson = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const token = accessTokenProvider ? await accessTokenProvider() : null;
  const res = await fetch(url, {
    ...init,
    headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers }
  });
  if (!res.ok) {
    if (res.status === 401) unauthorizedHandler?.();
    let problem: ProblemDetails = {};
    try {
      problem = (await res.json()) as ProblemDetails;
    } catch {
      /* the body is not JSON */
    }
    throw new HttpError(res.status, problem.code, url, problem);
  }
  return (await res.json()) as T;
};
