import { allBooks, epubFile, importBooks, openFromLibrary, waitForPage } from './book-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

test.use({ trace: BOOK_TRACE });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Your library is empty')).toBeVisible();
});

test('imports books and shows them as grid and list', async ({ page }) => {
  await importBooks(
    page,
    epubFile('harbour.epub'),
    epubFile('lamp.epub', { title: 'The Lamp', author: 'Bo Sample', cover: false }),
  );
  await expect(page.getByRole('status')).toHaveText('Added 2 books.');

  const cards = allBooks(page).getByRole('listitem');
  const harbour = cards.filter({ hasText: 'The Quiet Harbour' });
  const lamp = cards.filter({ hasText: 'The Lamp' });
  const expectBothBooks = async () => {
    await expect(cards).toHaveCount(2);
    await expect(harbour).toContainText('Ada Example');
    // The image has really been decoded, not just added to the page.
    await expect
      .poll(() => harbour.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    await expect(lamp).toContainText('Bo Sample');
    await expect(lamp.locator('img')).toHaveCount(0);
  };
  await expectBothBooks();
  // Nothing has been opened yet.
  await expect(page.getByRole('heading', { name: 'Continue Reading' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Show as list' }).click();
  await expectBothBooks();

  // Books, covers and the chosen view are still there after a reload.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Show as grid' })).toBeVisible();
  await expectBothBooks();
});

test('reports duplicates and files that are not books', async ({ page }) => {
  await importBooks(page, epubFile('harbour.epub'));
  const status = page.getByRole('status');
  await expect(status).toHaveText('Added “The Quiet Harbour”.');

  await importBooks(page, epubFile('same-book.epub'));
  await expect(status).toHaveText('“The Quiet Harbour” is already in your library.');

  await importBooks(page, {
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello'),
  });
  await expect(status).toHaveText('“notes.txt” isn’t a book or comic Kanso can open.');
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(1);

  await status.getByRole('button').click();
  await expect(status).toBeEmpty();
});

test('removes a book only after confirmation', async ({ page }) => {
  await importBooks(page, epubFile('harbour.epub'));
  const card = allBooks(page).getByRole('listitem');
  const dialog = page.getByRole('dialog');

  await page.getByRole('button', { name: 'Actions for The Quiet Harbour' }).click();
  await dialog.getByRole('button', { name: 'Remove from library' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toHaveCount(1);

  // Escape and Back close the dialog without leaving the library.
  await card.click({ button: 'right' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await card.click({ button: 'right' });
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(card).toHaveCount(1);

  await card.click({ button: 'right' });
  await dialog.getByRole('button', { name: 'Remove from library' }).click();
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Your library is empty')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Your library is empty')).toBeVisible();

  // The same file can be added again, so nothing of it was left behind.
  await importBooks(page, epubFile('harbour.epub'));
  await expect(card).toHaveCount(1);
});

test('lists opened books under Continue Reading, the latest first', async ({ page }) => {
  await importBooks(page, epubFile('a.epub', { title: 'Alpha' }));
  await importBooks(page, epubFile('b.epub', { title: 'Beta' }));
  const recent = page.getByRole('region', { name: 'Continue Reading' }).getByRole('listitem');

  for (const title of ['Beta', 'Alpha']) {
    await openFromLibrary(page, title);
    await page.goBack();
    await expect(recent.first()).toContainText(title);
  }
  await expect(recent).toHaveCount(2);
  await expect(recent.first()).toContainText('Ada Example');
  await expect(recent.first()).toContainText('0%');

  await recent.last().getByRole('button').click();
  await waitForPage(page);
  await expect(page).toHaveURL(/#\/read\//);
});
