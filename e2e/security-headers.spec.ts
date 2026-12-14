import { expect, test, type Page } from '@playwright/test';
import { configuredHeaders, findHeaderProblems } from '../src/test/securityPolicy';

// `vite preview` does not read vercel.json, so these tests replay the exact headers it defines onto every
// response and then browse the app. Any CSP violation (a blocked script, style, image or request) or a
// browser complaint about the headers fails the test, so a policy that would break the app on Vercel
// fails here first. upgrade-insecure-requests is dropped because the test server is plain http://localhost.

const headers = configuredHeaders();
const replayed = { ...headers };
replayed['content-security-policy'] = headers['content-security-policy']
  .split(';')
  .map(d => d.trim())
  .filter(d => d && d !== 'upgrade-insecure-requests')
  .join('; ');

async function enforceHeaders(page: Page) {
  const problems: string[] = [];
  await page.route('**/*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...replayed } });
  });
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', e => {
      (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} blocked ${e.blockedURI}`);
    });
  });
  page.on('console', msg => {
    const text = msg.text();
    if (/Content Security Policy|Refused to|Permissions[- ]Policy|Cross-Origin-Opener-Policy|MIME type/i.test(text)) problems.push(text);
  });
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  return {
    problems,
    violations: () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)
  };
}

test('vercel.json defines the required security headers', () => {
  expect(findHeaderProblems(headers)).toEqual([]);
});

test('the replayed headers reach the browser', async ({ page }) => {
  await enforceHeaders(page);
  const response = await page.goto('/');
  const received = response!.headers();
  expect(received['x-content-type-options']).toBe('nosniff');
  expect(received['x-frame-options']).toBe('DENY');
  expect(received['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(received['referrer-policy']).toBe('strict-origin-when-cross-origin');
});

test('the app runs under the policy: dashboard, AI, every module and key screens', async ({ page }) => {
  const seen = await enforceHeaders(page);
  const violations: string[] = [];
  const visit = async (path: string) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Loading module…')).toHaveCount(0);
    await expect(page.locator('main [role="alert"]')).toHaveCount(0);
    violations.push(...(await seen.violations()).map(v => `${path}: ${v}`));
  };

  await visit('/');
  await visit('/ai');
  const modules = page.locator('#app-sidebar [id^="nav-module-"]');
  const ids: string[] = [];
  for (let i = 0; i < (await modules.count()); i++) ids.push((await modules.nth(i).getAttribute('id'))!.replace('nav-module-', ''));
  expect(ids).toHaveLength(17);
  for (const id of ids) await visit(`/m/${id}`);

  // Screens that use charts, remote avatars, forms and the report engine.
  await visit('/m/hr/employee-management/emp-mgmt-proc/tx-emp-master');
  await visit('/m/system-management/company-organization-setup/company-setup/tx-company-profile');
  await visit('/m/financial-accounting/general-ledger/gl-proc/tx-journal-entries');
  await visit('/m/business-intelligence/report-builder/rep-builder-proc/tx-custom-rep-builder');
  await page.getByRole('button', { name: 'Run Query' }).click();
  await expect(page.getByText('No Query Executed Yet')).toHaveCount(0);
  violations.push(...(await seen.violations()).map(v => `report builder: ${v}`));

  expect(violations).toEqual([]);
  expect(seen.problems).toEqual([]);
});

test('theme and language switches work under the policy', async ({ page }) => {
  const seen = await enforceHeaders(page);
  await page.goto('/m/financial-accounting');
  const html = page.locator('html');
  const wasDark = ((await html.getAttribute('class')) ?? '').includes('dark');
  await page.locator('#theme-toggle-btn').click();
  await expect(html).toHaveClass(wasDark ? /^(?!.*dark)/ : /dark/);
  await page.locator('#locale-toggle-btn').click();
  await expect(html).toHaveAttribute('dir', 'rtl');
  expect(await seen.violations()).toEqual([]);
  expect(seen.problems).toEqual([]);
});

test('another origin cannot frame the app (frame-ancestors and X-Frame-Options)', async ({ page }) => {
  const base = test.info().project.use.baseURL!;
  const embed = async (withProtection: boolean) => {
    await page.unrouteAll();
    const sent = { ...replayed };
    if (!withProtection) {
      delete sent['x-frame-options'];
      sent['content-security-policy'] = replayed['content-security-policy']
        .split(';')
        .map(d => d.trim())
        .filter(d => !d.startsWith('frame-ancestors') && !d.startsWith('frame-src'))
        .join('; ');
    }
    await page.route('**/*', async route => {
      if (new URL(route.request().url()).hostname === 'embedder.test') {
        return route.fulfill({ contentType: 'text/html', body: `<iframe src="${base}/"></iframe>` });
      }
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), ...sent } });
    });
    await page.goto('http://embedder.test/');
    await page.waitForTimeout(1500);
    return page.frames().map(f => f.url());
  };

  // Control: without the two protections the app loads inside the other origin's frame.
  expect(await embed(false)).toContain(`${base}/`);
  // With them, the browser refuses to render the frame.
  const frames = await embed(true);
  expect(frames).not.toContain(`${base}/`);
  expect(frames).toContain('chrome-error://chromewebdata/');
});
