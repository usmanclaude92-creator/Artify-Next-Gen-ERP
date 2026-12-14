import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configuredHeaders, findHeaderProblems, parseCsp } from './securityPolicy';

const root = process.cwd();

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !path.includes(`${join('src', 'test')}`)) out.push(path);
  }
  return out;
}
const files = sourceFiles(resolve(root, 'src')).map(f => ({ path: relative(root, f), text: readFileSync(f, 'utf8') }));

describe('security headers in vercel.json', () => {
  const config = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'));
  const headers = configuredHeaders();

  it('meet the required policy', () => {
    expect(findHeaderProblems(headers)).toEqual([]);
  });

  it('apply to every path, including the SPA rewrite and static assets', () => {
    expect(config.headers).toHaveLength(1);
    expect(config.headers[0].source).toBe('/(.*)');
  });

  it('keep the install command and the SPA rewrite intact', () => {
    expect(config.installCommand).toBe('bun install --frozen-lockfile');
    expect(config.rewrites).toEqual([{ source: '/(.*)', destination: '/index.html' }]);
  });

  it('forbid framing by any origin and sniffing of content types', () => {
    const csp = parseCsp(headers['content-security-policy']);
    expect(csp['frame-ancestors']).toEqual(["'none'"]);
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
  });

  it('allow no inline or eval script execution', () => {
    const csp = parseCsp(headers['content-security-policy']);
    expect(csp['script-src']).toEqual(["'self'"]);
    expect(csp['object-src']).toEqual(["'none'"]);
  });
});

describe('findHeaderProblems rejects weakened policies', () => {
  const good = configuredHeaders();
  const withCsp = (change: (csp: string) => string) => ({ ...good, 'content-security-policy': change(good['content-security-policy']) });

  it('flags unsafe-eval, unsafe-inline and wildcards', () => {
    expect(findHeaderProblems(withCsp(c => c.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'")))).not.toEqual([]);
    expect(findHeaderProblems(withCsp(c => c.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")))).not.toEqual([]);
    expect(findHeaderProblems(withCsp(c => c.replace("connect-src 'self'", 'connect-src *')))).not.toEqual([]);
    expect(findHeaderProblems(withCsp(c => c.replace("default-src 'self'", 'default-src https:')))).not.toEqual([]);
  });

  it('flags a missing frame-ancestors, a missing header and a new remote image origin', () => {
    expect(findHeaderProblems(withCsp(c => c.replace("frame-ancestors 'none'; ", '')))).not.toEqual([]);
    const { 'x-content-type-options': _removed, ...without } = good;
    expect(findHeaderProblems(without)).toContain('x-content-type-options is missing');
    expect(findHeaderProblems(withCsp(c => c.replace('https://images.unsplash.com', 'https://images.unsplash.com https://cdn.example.com')))).not.toEqual([]);
  });

  it('flags HSTS preload and a short max-age', () => {
    expect(findHeaderProblems({ ...good, 'strict-transport-security': 'max-age=63072000; includeSubDomains; preload' })).not.toEqual([]);
    expect(findHeaderProblems({ ...good, 'strict-transport-security': 'max-age=60; includeSubDomains' })).not.toEqual([]);
  });
});

// The policy is only valid if the code respects it. These fail when someone adds something the CSP would block.
describe('application code stays within the policy', () => {
  it('never evaluates strings as code (script-src has no unsafe-eval)', () => {
    const offenders = files.filter(f => /\beval\s*\(|new\s+Function\s*\(|\bFunction\s*\(\s*['"`]/.test(f.text.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')));
    expect(offenders.map(f => f.path)).toEqual([]);
  });

  it('never passes a string to setTimeout or setInterval', () => {
    const offenders = files.filter(f => /\bset(Timeout|Interval)\s*\(\s*['"`]/.test(f.text));
    expect(offenders.map(f => f.path)).toEqual([]);
  });

  it('has no inline scripts or event-handler attributes in index.html', () => {
    const html = readFileSync(resolve(root, 'index.html'), 'utf8');
    const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m => !/\bsrc=/.test(m[1]) || m[2].trim() !== '');
    expect(inline).toHaveLength(0);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/<style\b/i);
  });

  it('makes network requests only from the data-source seam (connect-src is self)', () => {
    const pattern = /\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket|new\s+EventSource|sendBeacon/;
    const offenders = files.filter(f => pattern.test(f.text) && f.path !== join('src', 'services', 'dataSource.ts'));
    expect(offenders.map(f => f.path)).toEqual([]);
  });

  it('loads remote images only from origins that img-src allows', () => {
    const allowed = parseCsp(configuredHeaders()['content-security-policy'])['img-src'].filter(s => s.startsWith('https://'));
    const remote = new Set<string>();
    for (const f of files) {
      for (const m of f.text.matchAll(/\b(?:src|avatar|image|photo|logo)[A-Za-z]*\s*[:=]\s*\{?\s*['"`](https?:\/\/[^/'"`]+)/g)) remote.add(m[1]);
    }
    expect([...remote].filter(origin => !allowed.includes(origin))).toEqual([]);
  });

  it('embeds no frames, objects or external scripts', () => {
    const offenders = files.filter(f => /<iframe\b|<object\b|<embed\b|createElement\(\s*['"]script['"]/.test(f.text));
    expect(offenders.map(f => f.path)).toEqual([]);
  });
});
