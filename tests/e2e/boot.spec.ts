import { expect, test } from './fixtures';

test('opens an empty library that can store data', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await expect(page.getByText('Your library is empty')).toBeVisible();

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('On this device')).toBeVisible();
});

test('shows no internal project terms', async ({ page }) => {
  const internalTerms = /\b(slice|phase|milestone|todo|spec|placeholder|coming soon|sqlite)\b/i;

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(internalTerms);

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(internalTerms);
});

test('works with the browser history', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/#\/settings$/);

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();

  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
});

test('goes back to the library after opening settings directly', async ({ page }) => {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
});
