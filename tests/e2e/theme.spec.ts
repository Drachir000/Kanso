import { expect, test } from './fixtures';

test('keeps the chosen theme after a full reload', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.getByRole('radio', { name: 'Paper Light' })).toBeChecked();

  await page.getByText('OLED Black').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'oled');

  await page.reload();
  await expect(page.getByRole('radio', { name: 'OLED Black' })).toBeChecked();
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  // Proves that the theme came from the database and not from another browser store.
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
});
