import { expect, test } from '@playwright/test';

test('dark theme toggles and persists across reloads', async ({ page }) => {
  await page.goto('/');
  const html = page.locator('html');
  const wasDark = ((await html.getAttribute('class')) ?? '').includes('dark');
  await page.locator('#theme-toggle-btn').click();
  await expect(html).toHaveClass(wasDark ? /^(?!.*dark)/ : /dark/);
  await page.reload();
  await expect(html).toHaveClass(wasDark ? /^(?!.*dark)/ : /dark/);
});

test('Arabic switches the shell to right to left and back', async ({ page }) => {
  await page.goto('/m/financial-accounting');
  await page.locator('#locale-toggle-btn').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('#app-sidebar')).toContainText('لوحة القيادة التنفيذية');
  await expect(page.locator('#app-sidebar')).toContainText('المحاسبة المالية');

  // The sidebar sits on the right in RTL.
  const box = (await page.locator('#app-sidebar').boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(box.x + box.width).toBeGreaterThan(width - 2);

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.locator('#locale-toggle-btn').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
});

test('Reset demo data clears saved module state but keeps theme and language', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('artify_erp_hr_employees', '[]');
    localStorage.setItem('ARTIFY_ERP_BANKING_TREASURY_V2_x', '[]');
    localStorage.setItem('artify_erp_theme', 'dark');
  });
  await page.getByRole('button', { name: /Nasser|NA/ }).first().click();
  await page.getByRole('button', { name: 'Reset demo data' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Confirm' }).click()]);

  const stored = await page.evaluate(() => ({
    hr: localStorage.getItem('artify_erp_hr_employees'),
    bank: localStorage.getItem('ARTIFY_ERP_BANKING_TREASURY_V2_x'),
    theme: localStorage.getItem('artify_erp_theme')
  }));
  expect(stored).toEqual({ hr: null, bank: null, theme: 'dark' });
});
