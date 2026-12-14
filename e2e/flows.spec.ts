import { expect, test } from '@playwright/test';

test('Quality: raise a non-conformance report', async ({ page }) => {
  await page.goto('/m/quality/non-conformance');
  await page.getByRole('button', { name: 'Raise NCR' }).click();

  const dialog = page.locator('form').filter({ has: page.getByRole('button', { name: 'Create NCR & Issue Tag' }) });
  await dialog.getByLabel('NCR Title / Non-Conformance Description').fill('E2E weld porosity on flange batch');
  await dialog.getByLabel('Item Code').fill('E2E-ITEM-001');
  await dialog.getByLabel('Lot / Batch Number').fill('E2E-LOT-42');
  await dialog.getByRole('button', { name: 'Create NCR & Issue Tag' }).click();

  await expect(page.getByRole('button', { name: 'Create NCR & Issue Tag' })).toHaveCount(0);
  await expect(page.locator('main')).toContainText('E2E weld porosity on flange batch');
});

test('global search opens with Ctrl+K and navigates to a result', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Executive Directorate Dashboard' })).toBeVisible();
  await page.keyboard.press('Control+k');
  const input = page.getByPlaceholder(/search/i).last();
  await expect(input).toBeVisible();
  await input.fill('General Ledger');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/m\/financial-accounting/);
});

test('module pop-ups are dialogs: focus moves in, Escape closes, focus returns', async ({ page }) => {
  await page.goto('/m/quality/non-conformance');
  const opener = page.getByRole('button', { name: 'Raise NCR' });
  await opener.focus();
  await opener.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog.locator(':focus')).toHaveCount(1);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});
