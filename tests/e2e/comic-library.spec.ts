import type { Page } from '@playwright/test';
import { createRar } from '../fixtures/rar';
import { ENCRYPTED_7Z, SOLID_7Z } from '../fixtures/seven-zip';
import {
  comicFilesWithInfo,
  comicPageSize,
  createCbz,
  LANTERN_INFO,
  type ComicInfoFields,
} from '../fixtures/synthetic-comic';
import { createZip } from '../fixtures/zip';
import { allBooks, epubFile, importBooks, openFromLibrary, type UploadFile } from './book-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/*
 * Runs on the dev server and on the production bundle, because each finds the worker and the WASM
 * files in its own way.
 */

// One of the tests also opens an ebook.
test.use({ trace: BOOK_TRACE });

const upload = (name: string, bytes: Uint8Array): UploadFile => ({
  name,
  mimeType: 'application/octet-stream',
  buffer: Buffer.from(bytes),
});

const infoWithTitle = (Title: string, more: ComicInfoFields = {}): ComicInfoFields => ({
  ...LANTERN_INFO,
  Title,
  ...more,
});

const comicCard = (page: Page, title: string) =>
  allBooks(page).getByRole('listitem').filter({ hasText: title });

/** Every page of the test comics has a width of its own. */
const coverSize = (page: Page, title: string) =>
  comicCard(page, title)
    .locator('img')
    .evaluate(async (cover: HTMLImageElement) => {
      await cover.decode();
      return { width: cover.naturalWidth, height: cover.naturalHeight };
    });

const archives = [
  {
    kind: 'a ZIP archive',
    file: () => upload('lantern.cbz', createCbz()),
    title: 'The Paper Lantern',
    author: 'Mio Kanda, Ren Abe',
    summary: 'CBZ · 4 pages',
  },
  {
    kind: 'a ZIP archive with the name of a RAR archive',
    file: () => upload('misnamed.cbr', createCbz(infoWithTitle('Wrong Label', { frontCover: 2 }))),
    title: 'Wrong Label',
    author: 'Mio Kanda, Ren Abe',
    summary: 'CBZ · 4 pages',
    cover: 3,
  },
  {
    kind: 'a solid 7z archive, unpacked by libarchive',
    file: () => upload('orchard.cb7', SOLID_7Z.bytes),
    title: 'The Glass Orchard',
    author: 'Aki Sora',
    summary: 'CB7 · 4 pages',
  },
  {
    kind: 'a solid RAR5 archive with the name of a ZIP archive, unpacked by libarchive',
    file: () =>
      upload(
        'river.cbz',
        createRar(comicFilesWithInfo(infoWithTitle('River Letters')), {
          format: 'rar5',
          isSolid: true,
        }),
      ),
    title: 'River Letters',
    author: 'Mio Kanda, Ren Abe',
    summary: 'CBR · 4 pages',
  },
  {
    kind: 'a solid RAR4 archive, unpacked by UnRAR',
    file: () =>
      upload(
        'Night_Train.cbr',
        createRar(comicFilesWithInfo(null), { format: 'rar4', isSolid: true }),
      ),
    title: 'Night Train',
    author: '',
    summary: 'CBR · 4 pages',
  },
];

for (const { kind, file, title, author, summary, cover = 1 } of archives) {
  test(`imports ${kind}`, async ({ page }) => {
    await page.goto('/');
    // Shared memory would need headers that block the covers of other servers.
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
    await importBooks(page, file());

    await expect(page.getByText(`Added “${title}”.`)).toBeVisible();
    const card = comicCard(page, title);
    await expect(card).toContainText(author);
    await expect(card).toContainText(summary);
    expect(await coverSize(page, title)).toEqual(comicPageSize(cover));

    await page.getByRole('button', { name: 'Show as list' }).click();
    await expect(card).toContainText(summary);
  });
}

test('adds books and comics together, and explains what it cannot open', async ({ page }) => {
  await page.goto('/');
  await importBooks(
    page,
    epubFile('harbour.epub'),
    upload('lantern.cbz', createCbz()),
    upload('orchard.cb7', SOLID_7Z.bytes),
  );
  await expect(page.getByText('Added 3 books.')).toBeVisible();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(3);

  await importBooks(page, upload('secret.cb7', ENCRYPTED_7Z));
  await expect(page.getByText('“secret.cb7” is protected with a password')).toBeVisible();

  const cutOff = createRar(comicFilesWithInfo(), { format: 'rar5' }).slice(0, -100);
  await importBooks(page, upload('cut-off.cbr', cutOff));
  await expect(page.getByText('“cut-off.cbr” is damaged and can’t be opened.')).toBeVisible();

  const notes = createZip([{ name: 'fake.jpg', data: 'Just a text' }]);
  await importBooks(page, upload('notes.cbz', notes));
  await expect(page.getByText('“notes.cbz” doesn’t contain any images.')).toBeVisible();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(3);

  // The books are as readable as before.
  await openFromLibrary(page, 'The Quiet Harbour');
});

test('recognizes a comic that is already there, and removes it', async ({ page }) => {
  await page.goto('/');
  await importBooks(page, upload('lantern.cbz', createCbz()));
  await expect(page.getByText('Added “The Paper Lantern”.')).toBeVisible();

  await importBooks(page, upload('same comic.cbr', createCbz()));
  await expect(page.getByText('“The Paper Lantern” is already in your library.')).toBeVisible();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(1);

  await page.getByRole('button', { name: 'Actions for The Paper Lantern' }).click();
  await page.getByRole('button', { name: 'Remove from library' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('Your library is empty')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Your library is empty')).toBeVisible();
});

test('shows details instead of opening a comic as an ebook', async ({ page }) => {
  await page.goto('/');
  await importBooks(page, upload('lantern.cbz', createCbz()));
  await allBooks(page).getByRole('button', { name: 'The Paper Lantern' }).first().click();

  await expect(page.getByRole('heading', { name: 'The Paper Lantern' })).toBeVisible();
  await expect(page.getByText('Mio Kanda, Ren Abe')).toBeVisible();
  await expect(page.getByText(/^CBZ · 4 pages · [\d.]+ KB$/)).toBeVisible();
  await expect(page.getByText('Kanso can’t show its pages yet')).toBeVisible();
  // Reading keys and taps belong to the pages of ebooks.
  await page.keyboard.press('ArrowRight');
  await page.mouse.click(5, 300);
  await expect(page.locator('foliate-view')).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'The Paper Lantern' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(comicCard(page, 'The Paper Lantern')).toBeVisible();
  await expect(page.getByText('Continue Reading')).toHaveCount(0);
});
