// Typed AFE API client. Types come from the API's own OpenAPI document (src/services/apiTypes.ts, regenerated with
// `npm run api:types`), so a route change that the web does not follow fails `npm run lint`.
import { fetchJson, getDataSourceConfig, scopeHeaders, type RepositoryScope } from './dataSource';
import type { paths } from './apiTypes';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type PathsWith<M extends Method> = { [P in keyof paths]: paths[P] extends Record<M, unknown> ? P : never }[keyof paths];
type Op<P extends keyof paths, M extends Method> = paths[P] extends Record<M, infer O> ? O : never;
type Ok<O> = O extends { responses: infer R } ? (R extends { 200: { content: { 'application/json': infer T } } } ? T : R extends { 201: { content: { 'application/json': infer T } } } ? T : unknown) : unknown;
type Body<O> = O extends { requestBody: { content: { 'application/json': infer B } } } ? B : never;
type Query<O> = O extends { parameters: { query?: infer Q } } ? (Q extends never ? never : Q) : never;
type PathParams<O> = O extends { parameters: { path?: infer P } } ? (P extends never ? never : P) : never;

export interface CallOptions<O> {
  scope?: RepositoryScope;
  params?: PathParams<O>;
  query?: Query<O>;
  body?: Body<O>;
  /** Reuse the same key when retrying one logical request; a fresh one is made otherwise. */
  idempotencyKey?: string;
}

const baseUrl = () => {
  const cfg = getDataSourceConfig();
  const url = cfg.apiBaseUrl ?? (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '');
  if (!url) throw new Error('VITE_API_BASE_URL is not set.');
  return url;
};

export const buildUrl = (base: string, template: string, params?: object, query?: object): string => {
  const path = template.replace(/\{(\w+)\}/g, (_, k: string) => encodeURIComponent(String((params as Record<string, unknown> | undefined)?.[k])));
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) qs.set(k, String(v));
  const s = qs.toString();
  return `${base}${path}${s ? `?${s}` : ''}`;
};

async function call<M extends Method, P extends PathsWith<M>>(method: M, path: P, opts: CallOptions<Op<P, M>> = {}): Promise<Ok<Op<P, M>>> {
  const hasBody = opts.body !== undefined;
  const headers: Record<string, string> = { ...scopeHeaders(opts.scope) };
  if (hasBody) headers['Content-Type'] = 'application/json';
  if (method !== 'get') headers['Idempotency-Key'] = opts.idempotencyKey ?? globalThis.crypto.randomUUID();
  return fetchJson<Ok<Op<P, M>>>(buildUrl(baseUrl(), path as string, opts.params as object | undefined, opts.query as object | undefined), {
    method: method.toUpperCase(),
    headers,
    ...(hasBody ? { body: JSON.stringify(opts.body) } : {})
  });
}

export const api = {
  get: <P extends PathsWith<'get'>>(path: P, opts?: CallOptions<Op<P, 'get'>>) => call('get', path, opts),
  post: <P extends PathsWith<'post'>>(path: P, opts?: CallOptions<Op<P, 'post'>>) => call('post', path, opts),
  put: <P extends PathsWith<'put'>>(path: P, opts?: CallOptions<Op<P, 'put'>>) => call('put', path, opts),
  patch: <P extends PathsWith<'patch'>>(path: P, opts?: CallOptions<Op<P, 'patch'>>) => call('patch', path, opts)
};
