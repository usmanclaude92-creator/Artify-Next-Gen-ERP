import { expect, test } from '@playwright/test';

test('sidebar navigation updates the URL and survives back, forward and reload', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Executive Directorate Dashboard' })).toBeVisible();

  await page.locator('#app-sidebar').getByText('Financial Accounting', { exact: true }).click();
  await expect(page).toHaveURL(/\/m\/financial-accounting$/);
  await expect(page.getByRole('heading', { name: 'Financial Accounting & Statutory Reporting' })).toBeVisible();

  await page.locator('#app-sidebar').getByRole('button', { name: /Accounts Receivable/ }).click();
  await expect(page).toHaveURL(/\/m\/financial-accounting\/accounts-receivable$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/m\/financial-accounting$/);
  await page.goForward();
  await expect(page).toHaveURL(/accounts-receivable$/);

  await page.reload();
  await expect(page).toHaveURL(/accounts-receivable$/);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Financial Accounting');
});

test('an unknown deep link falls back to the deepest valid page', async ({ page }) => {
  await page.goto('/m/financial-accounting/not-a-real-area');
  await expect(page).toHaveURL(/\/m\/financial-accounting$/);
  await page.goto('/m/not-a-module');
  await expect(page).toHaveURL(/\/$/);
});

test('every module opens without a page error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  const modules = page.locator('#app-sidebar [id^="nav-module-"]');
  const count = await modules.count();
  expect(count).toBe(17);
  for (let i = 0; i < count; i++) {
    const id = (await modules.nth(i).getAttribute('id'))!.replace('nav-module-', '');
    await page.goto(`/m/${id}`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Loading module…')).toHaveCount(0);
    await expect(page.locator('main h1, main h2').first()).toBeVisible();
    // The error boundary renders role="alert" when a view crashes.
    await expect(page.locator('main [role="alert"]')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
