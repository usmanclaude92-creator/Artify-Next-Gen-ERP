import { expect, test } from '@playwright/test';

// Plan T-02: the general ledger refuses invalid vouchers and reverses posted ones.

const openVoucherForm = async (page: import('@playwright/test').Page, reference: string, narration: string) => {
  await page.goto('/m/financial-accounting/general-ledger');
  await page.getByRole('button', { name: 'New Journal Voucher' }).click();
  await page.getByLabel('Reference Number').fill(reference);
  await page.getByLabel('Narration').fill(narration);
};

test('General ledger: a balanced voucher posts and can be reversed once', async ({ page }) => {
  await openVoucherForm(page, 'E2E-1', 'E2E balanced voucher');
  await page.getByRole('button', { name: /Commit & Post to GL/ }).click();
  await expect(page.getByRole('button', { name: /Commit & Post to GL/ })).toHaveCount(0);
  await expect(page.locator('main')).toContainText('E2E balanced voucher');

  const card = page.locator('div').filter({ hasText: 'E2E balanced voucher' }).filter({ has: page.getByRole('button', { name: 'Reverse', exact: true }) }).last();
  await card.getByRole('button', { name: 'Reverse', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();

  await expect(page.getByText(/reversed by JV-/)).toBeVisible();
  await expect(page.getByText('Reversed', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Reversal', { exact: true })).toHaveCount(1);
});

test('General ledger: a header account is refused with a reason and the form stays open', async ({ page }) => {
  await openVoucherForm(page, 'E2E-2', 'E2E header account attempt');
  await page.getByLabel('Account code').first().selectOption('1010'); // control account with sub-accounts
  await page.getByRole('button', { name: /Commit & Post to GL/ }).click();

  await expect(page.getByText(/Not posted:.*header\/control account/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Commit & Post to GL/ })).toBeVisible();
});

test('Period-end: year-end closing posts once and a second run is refused', async ({ page }) => {
  await page.goto('/m/financial-accounting/period-end-accounting');
  await page.getByRole('button', { name: /Fiscal Year-End Closing/ }).first().click();
  const run = page.getByRole('button', { name: /Execute Year-End Close/ });
  await run.click();
  await expect(page.getByText(/successfully closed/)).toBeVisible();
  await run.click();
  await expect(page.getByText(/Year-end closing not posted/)).toBeVisible();
});
