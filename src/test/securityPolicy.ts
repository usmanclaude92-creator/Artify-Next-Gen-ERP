import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Shared by the unit test (src/test/securityHeaders.test.ts) and the Playwright spec
// (e2e/security-headers.spec.ts). vercel.json is the only place the policy is defined.

export type HeaderMap = Record<string, string>;

/** Response headers that vercel.json applies to every path, keyed by lower-case name. */
export function configuredHeaders(): HeaderMap {
  const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'));
  const rule = (config.headers ?? []).find((h: { source: string }) => h.source === '/(.*)');
  const out: HeaderMap = {};
  for (const { key, value } of rule?.headers ?? []) out[String(key).toLowerCase()] = String(value);
  return out;
}

/** Splits a Content-Security-Policy value into directive name -> source list. */
export function parseCsp(csp: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const part of csp.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) out[name.toLowerCase()] = sources;
  }
  return out;
}

// Directives that must not be broadened with these keywords or wildcards, whatever else changes.
const NEVER = ["'unsafe-eval'", "'unsafe-inline'", "'unsafe-hashes'", "'wasm-unsafe-eval'", '*', 'http:', 'https:', 'ws:', 'wss:'];

/**
 * Checks a set of response headers (lower-case names) against the policy and returns a list of
 * problems; an empty list means the headers are as required. Used on vercel.json and on live responses.
 */
export function findHeaderProblems(headers: HeaderMap): string[] {
  const problems: string[] = [];
  const need = (name: string, expected: string | RegExp) => {
    const actual = headers[name];
    if (actual === undefined) problems.push(`${name} is missing`);
    else if (typeof expected === 'string' ? actual !== expected : !expected.test(actual)) {
      problems.push(`${name} is "${actual}"`);
    }
  };

  need('x-content-type-options', 'nosniff');
  need('x-frame-options', 'DENY');
  need('referrer-policy', 'strict-origin-when-cross-origin');
  need('cross-origin-opener-policy', 'same-origin');
  need('strict-transport-security', /^max-age=(\d{8,}); includeSubDomains$/);
  const hsts = /max-age=(\d+)/.exec(headers['strict-transport-security'] ?? '');
  if (hsts && Number(hsts[1]) < 31536000) problems.push('strict-transport-security max-age is under one year');
  if (/preload/i.test(headers['strict-transport-security'] ?? '')) problems.push('HSTS preload needs an explicit owner decision');

  const permissions = headers['permissions-policy'];
  if (permissions === undefined) problems.push('permissions-policy is missing');
  else {
    for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb']) {
      if (!new RegExp(`(^|, )${feature}=\\(\\)`).test(permissions)) problems.push(`permissions-policy does not disable ${feature}`);
    }
  }

  const cspHeader = headers['content-security-policy'];
  if (cspHeader === undefined) {
    problems.push('content-security-policy is missing');
    return problems;
  }
  const csp = parseCsp(cspHeader);
  const only = (directive: string, expected: string[]) => {
    const actual = csp[directive];
    if (!actual) problems.push(`CSP ${directive} is missing`);
    else if (actual.join(' ') !== expected.join(' ')) problems.push(`CSP ${directive} is "${actual.join(' ')}"`);
  };
  only('default-src', ["'self'"]);
  only('script-src', ["'self'"]);
  only('style-src', ["'self'"]);
  only('connect-src', ["'self'", 'https://ep-proud-hill-bh5plk6f.neonauth.c-10.eu-central-1.aws.neon.tech', 'https://br-winter-leaf-bhnl7fxz-afeapi.compute.c-10.eu-central-1.aws.neon.tech']);
  only('font-src', ["'self'"]);
  only('frame-src', ["'none'"]);
  only('frame-ancestors', ["'none'"]);
  only('object-src', ["'none'"]);
  only('base-uri', ["'self'"]);
  only('form-action', ["'self'"]);
  if (!csp['upgrade-insecure-requests']) problems.push('CSP upgrade-insecure-requests is missing');

  // Images are the only place a remote origin is allowed (demo avatars from Unsplash).
  only('img-src', ["'self'", 'data:', 'https://images.unsplash.com']);

  for (const [directive, sources] of Object.entries(csp)) {
    for (const source of sources) {
      if (NEVER.includes(source)) problems.push(`CSP ${directive} allows ${source}`);
    }
  }
  return problems;
}
