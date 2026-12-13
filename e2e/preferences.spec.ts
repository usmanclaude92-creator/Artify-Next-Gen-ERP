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
