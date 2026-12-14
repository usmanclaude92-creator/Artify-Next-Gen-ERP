import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Visual regression (plan A12). Baselines are stored next to this file in `screenshots.spec.ts-snapshots/`
// and must be generated on the CI runner, because fonts differ from other machines:
// run the "Update screenshots" workflow (Actions tab) after an intentional visual change.
// Until the first baselines are committed these tests are skipped.
const BASELINES = 'e2e/screenshots.spec.ts-snapshots';
const hasBaselines = existsSync(BASELINES);

const PAGES = [
  { name: 'dashboard', path: '/' },
  { name: 'ai-command', path: '/ai' },
  { name: 'finance', path: '/m/financial-accounting' },
  { name: 'hr', path: '/m/hr' },
  { name: 'system-management', path: '/m/system-management' }
];

async function settle(page: import('@playwright/test').Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Loading module…')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

test.describe('visual baselines', () => {
  test.skip(!hasBaselines, 'No baselines yet: run the "Update screenshots" workflow.');
  test.use({ viewport: { width: 1440, height: 900 } });

  for (const theme of ['light', 'dark'] as const) {
    for (const { name, path } of PAGES) {
      test(`${name} (${theme})`, async ({ page }) => {
        await page.addInitScript(t => {
          localStorage.setItem('artify_erp_theme', t);
          localStorage.setItem('artify_erp_locale', 'en');
        }, theme);
        await page.goto(path);
        await settle(page);
        await expect(page).toHaveScreenshot(`${name}-${theme}.png`, { animations: 'disabled', maxDiffPixelRatio: 0.02 });
      });
    }
  }

  test('dashboard in Arabic (right to left)', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('artify_erp_theme', 'light');
      localStorage.setItem('artify_erp_locale', 'ar');
    });
    await page.goto('/');
    await settle(page);
    await expect(page).toHaveScreenshot('dashboard-arabic.png', { animations: 'disabled', maxDiffPixelRatio: 0.02 });
  });

  test('dashboard on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      localStorage.setItem('artify_erp_theme', 'light');
      localStorage.setItem('artify_erp_locale', 'en');
    });
    await page.goto('/');
    await settle(page);
    await expect(page).toHaveScreenshot('dashboard-mobile.png', { animations: 'disabled', maxDiffPixelRatio: 0.02 });
  });
});
