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

/** GET a JSON resource from the API; throws with the status on failure. */
export const fetchJson = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(url, { ...init, headers: { Accept: 'application/json', ...init?.headers } });
  if (!res.ok) throw new Error(`Request to ${url} failed with ${res.status}`);
  return (await res.json()) as T;
};
