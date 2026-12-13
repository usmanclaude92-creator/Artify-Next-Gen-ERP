import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// Guards the A8 accessibility pass: no critical or serious axe findings on the main pages in either theme.
const PAGES = ['/', '/ai', '/m/financial-accounting', '/m/system-management', '/m/hr', '/m/quality', '/m/banking-treasury'];

for (const theme of ['light', 'dark'] as const) {
  test(`no critical or serious axe findings (${theme})`, async ({ page }) => {
    await page.addInitScript(t => localStorage.setItem('artify_erp_theme', t), theme);
    const report: string[] = [];
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await expect(page.getByText('Loading module…')).toHaveCount(0);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      for (const v of results.violations.filter(v => v.impact === 'critical' || v.impact === 'serious')) {
        report.push(`${path}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.html.slice(0, 120)}`);
      }
    }
    expect(report).toEqual([]);
  });
}
