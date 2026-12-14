// Checks the security headers of a deployed URL against the policy in vercel.json (src/test/securityPolicy.ts).
//   npm run check:headers -- https://erp.artifysols.com
// For a protected Vercel Preview, pass a session cookie obtained from a share link in SECURITY_HEADERS_COOKIE
// (for example "_vercel_jwt=..."); never commit it. Exits 1 when any response is missing or weakens a header.
import { findHeaderProblems, type HeaderMap } from '../src/test/securityPolicy.ts';

const base = process.argv[2]?.replace(/\/$/, '');
if (!base) {
  console.error('Usage: npm run check:headers -- <https://deployment-url>');
  process.exit(2);
}
const cookie = process.env.SECURITY_HEADERS_COOKIE;

async function get(path: string) {
  const res = await fetch(`${base}${path}`, { headers: cookie ? { cookie } : {}, redirect: 'manual' });
  const headers: HeaderMap = {};
  res.headers.forEach((value, key) => (headers[key.toLowerCase()] = value));
  return { path, status: res.status, headers, body: await res.text() };
}

const home = await get('/');
const asset = /src="(\/assets\/[^"]+\.js)"/.exec(home.body)?.[1];
const responses = [home, await get('/m/financial-accounting/general-ledger'), ...(asset ? [await get(asset)] : []), await get('/brand/mark.png')];

let failed = false;
if (!asset) {
  console.error('FAIL: the home page did not reference a /assets/*.js bundle (is the URL protected or wrong?)');
  failed = true;
}
for (const r of responses) {
  const problems = r.status === 200 ? findHeaderProblems(r.headers) : [`status ${r.status}`];
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${r.status} ${r.path}`);
  for (const p of problems) console.log(`       - ${p}`);
  if (problems.length) failed = true;
}
if (!failed) {
  console.log('\nHeaders served on the home page:');
  for (const key of ['content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy', 'strict-transport-security']) {
    console.log(`  ${key}: ${home.headers[key]}`);
  }
}
process.exit(failed ? 1 : 0);
