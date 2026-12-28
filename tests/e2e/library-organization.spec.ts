import type { Locator, Page } from '@playwright/test';
import type { ComicInfoFields } from '../fixtures/synthetic-comic';
import { createCbz } from '../fixtures/synthetic-comic';
import { calibreSeries, epub3Series, type SyntheticEpubOptions } from '../fixtures/synthetic-epub';
import {
  allBooks,
  epubFile,
  importBooks,
  openFromLibrary,
  waitForPage,
  type UploadFile,
} from './book-helpers';
import { comicFile, PHONE } from './comic-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/* Series, shelves, filters and the explorer. Also runs on the production bundle. */
test.use({ trace: BOOK_TRACE, viewport: PHONE, hasTouch: true });

const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog');
const tab = (page: Page, name: string) => page.getByRole('tab', { name });
const mainNav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const allSeries = (page: Page) => page.getByRole('list', { name: 'All series' });
const volumes = (page: Page) => page.getByRole('list', { name: 'Volumes' }).getByRole('listitem');

/** A small book. The text makes each of them a different file. */
const book = (title: string, options: SyntheticEpubOptions = {}): UploadFile =>
  epubFile(`${title}.epub`, { title, chapters: 1, paragraphsPerChapter: 1, ...options });
const comic = (name: string, info: ComicInfoFields): UploadFile => comicFile(name, createCbz(info));

async function start(page: Page, ...files: UploadFile[]): Promise<void> {
  await page.goto('/');
  await importBooks(page, ...files);
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(files.length);
}

/** The titles in a list of books, from top to bottom. */
const titles = (items: Locator) =>
  items.evaluateAll((elements) =>
    elements.map((element) => element.querySelector('.font-serif')?.textContent ?? ''),
  );

async function openSeries(page: Page, name: string): Promise<void> {
  await allSeries(page).getByRole('button', { name }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

test('puts volumes into series on their own, in the order of their numbers', async ({ page }) => {
  await start(
    page,
    // What the book says itself comes before what its title looks like.
    book('Ten', { packageMetadata: epub3Series('The Lantern Road', 10) }),
    book('Two', { packageMetadata: epub3Series('The Lantern Road', 2) }),
    book('Half', { packageMetadata: calibreSeries('The Lantern Road', 2.5) }),
    comic('scan-b.cbz', { Title: 'Low Water', Series: 'Tide & Lamp', Number: '10' }),
    comic('scan-a.cbz', { Title: 'High Water', Series: 'Tide & Lamp', Number: '9' }),
    book('Night Train Vol. 10'),
    book('Night Train Vol. 2'),
    book('Night Train #1'),
    book('1984'),
  );

  await tab(page, 'Series').click();
  await expect(allSeries(page).getByRole('listitem')).toHaveCount(3);
  expect(await titles(allSeries(page).getByRole('listitem').getByRole('button'))).toEqual([
    'The Lantern Road',
    'Night Train',
    'Tide & Lamp',
  ]);
  await expect(allSeries(page)).toContainText('3 volumes');

  const expected = {
    'The Lantern Road': ['Two', 'Half', 'Ten'],
    'Night Train': ['Night Train #1', 'Night Train Vol. 2', 'Night Train Vol. 10'],
    'Tide & Lamp': ['High Water', 'Low Water'],
  };
  for (const [name, inOrder] of Object.entries(expected)) {
    await openSeries(page, name);
    expect(await titles(volumes(page))).toEqual(inOrder);
    await button(page, 'Back').click();
  }
  await openSeries(page, 'The Lantern Road');
  await expect(volumes(page).nth(1)).toContainText('2.5');
});

test('lets the reader correct a series, and never undoes that', async ({ page }) => {
  await start(
    page,
    book('Night Train Vol. 1'),
    book('Night Train Vol. 2'),
    book('Night Train Vol. 3'),
    book('The Day Train Vol. 4'),
    book('A Guide to Trains'),
  );
  await tab(page, 'Series').click();
  await openSeries(page, 'Night Train');

  await button(page, 'Rename').click();
  await dialog(page).getByLabel('Name').fill('Trains');
  await button(dialog(page), 'Rename').click();
  await expect(page.getByRole('heading', { name: 'Trains', level: 1 })).toBeVisible();

  await button(page, 'Reorder').click();
  await button(page, 'Move Night Train Vol. 3 up').click();
  await button(page, 'Move Night Train Vol. 3 up').click();
  await button(page, 'Save order').click();
  await expect(button(page, 'Reorder')).toBeVisible();
  const reordered = ['Night Train Vol. 3', 'Night Train Vol. 1', 'Night Train Vol. 2'];
  expect(await titles(volumes(page))).toEqual(reordered);

  await button(page, 'Add books').click();
  await dialog(page).getByRole('checkbox', { name: 'A Guide to Trains' }).check();
  await button(dialog(page), 'Add').click();
  await expect(volumes(page)).toHaveCount(4);

  await button(page, 'Actions for Night Train Vol. 1').click();
  await button(dialog(page), 'Series Trains, volume 2').click();
  await button(dialog(page), 'Remove from series').click();
  await expect(dialog(page).getByRole('button', { name: 'Series None' })).toBeVisible();
  await button(dialog(page), 'Close').click();
  await expect(volumes(page)).toHaveCount(3);
  await button(page, 'Back').click();

  await openSeries(page, 'The Day Train');
  await button(page, 'Merge').click();
  await dialog(page).getByRole('radio', { name: 'Trains' }).check();
  await button(dialog(page), 'Merge').click();
  await expect(page.getByRole('status')).toHaveText('Merged “The Day Train” into “Trains”.');
  await expect(allSeries(page).getByRole('listitem')).toHaveCount(1);

  // Still so after a restart, and new volumes find their way through the old names.
  await page.reload();
  await expect(allSeries(page).getByRole('listitem')).toHaveCount(1);
  await importBooks(page, book('Night Train Vol. 5'), book('The Day Train Vol. 6'));
  await expect(page.getByRole('status')).toHaveText('Added 2 books.');
  await expect(allSeries(page).getByRole('listitem')).toHaveCount(1);
  await openSeries(page, 'Trains');
  const inOrder = [
    'Night Train Vol. 3',
    'Night Train Vol. 2',
    'The Day Train Vol. 4',
    'Night Train Vol. 5',
    'The Day Train Vol. 6',
    'A Guide to Trains',
  ];
  await expect.poll(() => titles(volumes(page))).toEqual(inOrder);

  // The search for series leaves the volume alone that was taken out.
  await button(page, 'Back').click();
  await button(page, 'Find series').click();
  await expect(page.getByRole('status')).toHaveText('Found no other series.');
  await openSeries(page, 'Trains');
  await expect(volumes(page)).toHaveCount(6);
});

test('sorts books onto shelves, and finds them again', async ({ page }) => {
  await start(
    page,
    // Long enough to be in the middle of it.
    book('Harbour', { author: 'Cy Sample', chapters: 5, paragraphsPerChapter: 9 }),
    book('静かな港', { author: 'Ada Example', language: 'ja' }),
    comic('lamp.cbz', { Title: 'Lamp', Writer: 'Bo Sample', LanguageISO: 'en' }),
  );
  const shown = () => titles(allBooks(page).getByRole('listitem'));

  // One shelf from the list of shelves, the other one from the actions of a book.
  await tab(page, 'Shelves').click();
  await button(page, 'New shelf').click();
  await dialog(page).getByLabel('Name').fill('By the sea');
  await button(dialog(page), 'Create').click();
  await expect(dialog(page)).toHaveCount(0);
  await tab(page, 'All Books').click();

  await button(page, 'Actions for Harbour').click();
  await button(dialog(page), 'Shelves None').click();
  await dialog(page).getByRole('checkbox', { name: 'By the sea' }).check();
  await dialog(page).getByLabel('Name of a new shelf').fill('by the SEA');
  await button(dialog(page), 'Create').click();
  await expect(dialog(page).getByRole('status')).toHaveText(
    'There is already a shelf called “by the SEA”.',
  );
  await dialog(page).getByLabel('Name of a new shelf').fill('For the train');
  await button(dialog(page), 'Create').click();
  await expect(dialog(page).getByRole('checkbox', { name: 'For the train' })).toBeChecked();
  await button(dialog(page), 'Done').click();
  await button(dialog(page), 'Close').click();

  await tab(page, 'Shelves').click();
  await button(page, 'By the sea 1 book').click();
  await button(page, 'Add books').click();
  await dialog(page).getByRole('checkbox', { name: '静かな港' }).check();
  await button(dialog(page), 'Add').click();
  await expect(dialog(page)).toHaveCount(0);

  // Both shelves are still there after a restart, each with its own books.
  await page.reload();
  const onShelf = page.getByRole('list', { name: 'By the sea' }).getByRole('listitem');
  await expect(onShelf).toHaveCount(2);
  await page.goBack();
  await expect(button(page, 'By the sea 2 books')).toBeVisible();
  await button(page, 'For the train 1 book').click();
  await button(page, 'Delete shelf').click();
  await button(dialog(page), 'Delete').click();
  await expect(page.getByRole('list', { name: 'All shelves' }).getByRole('listitem')).toHaveCount(
    1,
  );

  await tab(page, 'All Books').click();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(3);
  await page.getByLabel('Format').selectOption('Comics');
  expect(await shown()).toEqual(['Lamp']);
  await page.getByLabel('Format').selectOption('Books');
  expect(await shown()).toHaveLength(2);
  await page.getByLabel('Language').selectOption('Japanese');
  expect(await shown()).toEqual(['静かな港']);
  await page.getByLabel('Status').selectOption('Finished');
  await expect(page.getByText('No books match.')).toBeVisible();
  await button(page, 'Clear filters').click();
  expect(await shown()).toHaveLength(3);
  await page.getByLabel('Filter by title or author').fill('sample har');
  expect(await shown()).toEqual(['Harbour']);
  await page.getByLabel('Filter by title or author').fill('');

  await page.getByLabel('Sort by').selectOption('By author');
  expect(await shown()).toEqual(['静かな港', 'Lamp', 'Harbour']);
  await page.getByLabel('Sort by').selectOption('By title');
  expect((await shown()).slice(0, 2)).toEqual(['Harbour', 'Lamp']);

  await openFromLibrary(page, 'Harbour');
  const footer = page.getByRole('contentinfo');
  const firstPage = (await footer.textContent()) ?? '';
  await page.keyboard.press('ArrowRight');
  await expect(footer).not.toHaveText(firstPage);
  await page.goBack();
  await page.getByLabel('Status').selectOption('Reading');
  await expect.poll(shown).toEqual(['Harbour']);
  await button(page, 'Library').click();
  await page.getByLabel('Status').selectOption('Unread');
  expect(await shown()).toHaveLength(2);
  await page.getByLabel('Sort by').selectOption('By last read');

  // Filters are remembered.
  await page.reload();
  await expect(page.getByLabel('Status')).toHaveValue('unread');
  await expect(page.getByLabel('Sort by')).toHaveValue('last_opened');
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(2);
  await page.getByLabel('Status').selectOption('Read and unread');
  expect((await shown())[0]).toBe('Harbour');
});

/** Puts files into the private storage of the page, which has real folders with real handles. */
async function createFolder(page: Page, name: string, files: Record<string, UploadFile>) {
  const contents = Object.entries(files).map(([path, { buffer }]) => ({
    path,
    base64: buffer.toString('base64'),
  }));
  await page.evaluate(
    async ([folderName, entries]) => {
      const storage = await navigator.storage.getDirectory();
      const root = await storage.getDirectoryHandle(folderName, { create: true });
      for (const { path, base64 } of entries) {
        const segments = path.split('/');
        const filename = segments.pop() ?? '';
        let folder = root;
        for (const segment of segments) {
          folder = await folder.getDirectoryHandle(segment, { create: true });
        }
        const file = await folder.getFileHandle(filename, { create: true });
        const writer = await file.createWritable();
        await writer.write(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
        await writer.close();
      }
      Object.assign(window, { showDirectoryPicker: () => Promise.resolve(root) });
    },
    [name, contents] as const,
  );
}

test('finds books in the folders of the computer', async ({ page }) => {
  await page.goto('/');
  await button(mainNav(page), 'Explorer').click();
  await expect(page.getByRole('heading', { name: 'Explorer' })).toBeVisible();
  await expect(button(page, 'Grant All Files Access')).toHaveCount(0);

  const info = { Series: 'Tide', LanguageISO: 'en' };
  await createFolder(page, 'My Books', {
    'Harbour.epub': book('Harbour'),
    'notes.txt': book('No book at all'),
    'Manga/100% Tide #10.cbz': comic('10.cbz', { ...info, Title: 'Tide Ten', Number: '10' }),
    'Manga/Tide #2.cbz': comic('2.cbz', { ...info, Title: 'Tide Two', Number: '2' }),
  });
  await button(page, 'Pick Folder').click();
  await expect(page.getByRole('heading', { name: 'My Books' })).toBeVisible();
  const entries = page.getByRole('list', { name: 'Files and folders' }).getByRole('listitem');
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toContainText('Manga');
  await expect(entries.nth(1)).toContainText('Harbour.epub');

  // A tap adds the book and opens it. Nothing but the book is on the screen then.
  await entries.nth(1).getByRole('button').click();
  await waitForPage(page);
  await expect(mainNav(page)).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'My Books' })).toBeVisible();
  await expect(mainNav(page)).toBeVisible();

  await entries.getByRole('button', { name: 'Manga' }).click();
  await expect(entries).toHaveCount(2);
  await page.getByRole('checkbox', { name: 'Select 100% Tide #10.cbz' }).check();
  await page.getByRole('checkbox', { name: 'Select Tide #2.cbz' }).check();
  await expect(page.getByRole('heading', { name: '2 selected' })).toBeVisible();
  await button(page, 'Add to library').click();
  await expect(page.getByRole('status')).toHaveText('Added 2 books.');

  // The way up: through the folders above, or step by step.
  await page.getByRole('navigation', { name: 'Folders above' }).getByText('My Books').click();
  await expect(page.getByRole('heading', { name: 'My Books' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Explorer' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(3);
  await tab(page, 'Series').click();
  await expect(allSeries(page)).toContainText('2 volumes');
});

test('watches a folder for new books', async ({ page }) => {
  await page.goto('/#/explorer');
  await createFolder(page, 'Inbox', { 'one.epub': book('One') });
  await button(page, 'Pick Folder').click();
  await page.getByText('Watch Folder').click();
  await expect(page.getByRole('switch', { name: 'Watch Folder' })).toBeChecked();
  await expect(page.getByRole('status')).toHaveText('Added “One”.');

  await createFolder(page, 'Inbox', { 'new/two.epub': book('Two') });
  await button(page, 'Scan Now').click();
  await expect(page.getByRole('status')).toHaveText('Added “Two”.');
  await button(page, 'Scan Now').click();
  await expect(page.getByRole('status')).toHaveText('No new books found.');

  // Kanso looks by itself after a restart, but does not bring back what was removed.
  await createFolder(page, 'Inbox', { 'three.epub': book('Three') });
  await page.goto('/#/');
  await button(page, 'Actions for One').click();
  await button(dialog(page), 'Remove from library').click();
  await button(dialog(page), 'Remove').click();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('Added “Three”.');
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(2);

  await button(mainNav(page), 'Explorer').click();
  await button(page, 'Stop watching Inbox').click();
  await expect(page.getByRole('list', { name: 'Watched folders' })).toHaveCount(0);
  await button(page, 'Remove access to Inbox').click();
  await button(dialog(page), 'Remove').click();
  await expect(page.getByRole('list', { name: 'Folders' })).toHaveCount(0);
  await button(mainNav(page), 'Library').click();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(2);
});

test('adds books where the browser cannot open folders', async ({ page }) => {
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showDirectoryPicker'));
  await page.goto('/');
  await button(mainNav(page), 'Explorer').click();
  await expect(page.getByText('This browser can’t open folders')).toBeVisible();
  await expect(button(page, 'Pick Folder')).toHaveCount(0);

  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Import Books from Device').click();
  await (await chooser).setFiles([book('One'), book('Two')]);
  await expect(page.getByRole('status')).toHaveText('Added 2 books.');
  await button(mainNav(page), 'Library').click();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(2);
});
