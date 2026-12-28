import type { Page } from '@playwright/test';
import { JURA_SPOILERS, JURA_VOLUMES, VERTICAL_BOOK } from '../fixtures/synthetic-epub';
import {
  allBooks,
  chapterFrames,
  epubFile,
  foundPassage,
  importBooks,
  linesOf,
  openFromLibrary,
  readerPosition,
  runSql,
  selectInBook,
  tapPage,
  waitForPage,
} from './book-helpers';
import { PHONE } from './comic-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/* Search, first mentions and the glossary. Also runs on the production bundle. */
test.use({ trace: BOOK_TRACE, viewport: PHONE, hasTouch: true });

const [VOL_1, VOL_2] = JURA_VOLUMES;
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const pill = (page: Page) => button(page, /^Return to /);
const earliest = (page: Page) => page.getByRole('region', { name: 'Earliest mention' });
const firstFive = (page: Page) => page.getByRole('region', { name: 'First 5 mentions' });
const savedPlace = (page: Page, title: string) =>
  runSql(
    page,
    'query',
    `SELECT location_cfi, chapter_index, char_offset, last_opened_at FROM books
     LEFT JOIN progress ON progress.book_id = books.id WHERE title = ?`,
    [title],
  );

async function importSeries(page: Page): Promise<void> {
  await page.goto('/');
  await importBooks(
    page,
    ...JURA_VOLUMES.map((options, index) => epubFile(`jura-${index + 1}.epub`, options)),
  );
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(3);
  // Series have no buttons yet.
  await runSql(
    page,
    'execute',
    `INSERT INTO series (id, name, sort_name, created_at, updated_at)
     VALUES ('jura', 'Chronicles of Jura', 'chronicles of jura', 1, 1)`,
  );
  for (const [index, { title }] of JURA_VOLUMES.entries()) {
    await runSql(
      page,
      'execute',
      `UPDATE books SET series_id = 'jura', series_index = ? WHERE title = ?`,
      [index + 1, title],
    );
  }
}

const whenIndexed = (page: Page, count: number) =>
  expect
    .poll(() => runSql(page, 'query', 'SELECT COUNT(*) AS n FROM books WHERE fts_indexed = 1'))
    .toEqual([{ n: count }]);

async function openChapter(page: Page, number: number): Promise<void> {
  await tapPage(page, 0.5);
  await button(page, 'Table of contents').click();
  await dialog(page, 'Table of contents')
    .getByRole('button', { name: `Chapter ${number}`, exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => headings(page)).toContain(`Chapter ${number}`);
  // The way back to the first page is not what these tests are about.
  if (await pill(page).isVisible()) await button(page, 'Stay here').click();
}

async function headings(page: Page): Promise<string[]> {
  const found = await Promise.all(
    chapterFrames(page).map((frame) =>
      frame.evaluate(() => document.querySelector('h1, h2')?.textContent ?? '').catch(() => ''),
    ),
  );
  return found;
}

async function openSearch(page: Page) {
  await tapPage(page, 0.5);
  await button(page, 'Search').click();
  const panel = dialog(page, 'Search');
  await expect(panel).toBeVisible();
  return panel;
}

async function lookUpFirstMention(page: Page, text: string) {
  await selectInBook(page, text);
  const menu = page.getByRole('toolbar', { name: 'Selected text' });
  await expect(menu.getByRole('button')).toHaveCount(9);
  const box = await menu.boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(PHONE.width);
  await button(page, 'First mention').click();
  const panel = dialog(page, 'First mention');
  await expect(earliest(page)).toBeVisible();
  return panel;
}

/** The mark lies exactly on the text that was looked for. */
async function expectFound(page: Page, text: string): Promise<void> {
  await expect.poll(async () => (await foundPassage(page)).length).toBeGreaterThan(0);
  await expect
    .poll(async () => {
      const [[mark], [line]] = [await foundPassage(page), await linesOf(page, text)];
      if (!mark || !line) return false;
      const isSame = Math.abs(mark.x - line.x) <= 2 && Math.abs(mark.y - line.y) <= 4;
      return isSame && line.x >= 0 && line.x < PHONE.width && line.y < PHONE.height;
    })
    .toBe(true);
}

test('searches a book, jumps to a result and returns', async ({ page }) => {
  await importSeries(page);
  await whenIndexed(page, 3);
  await openFromLibrary(page, VOL_2.title);
  await openChapter(page, 2);
  const start = await readerPosition(page);

  const panel = await openSearch(page);
  const field = panel.getByRole('searchbox');
  await expect(field).toBeFocused();
  await field.fill('veldora');
  await expect(panel.getByText('5 results')).toBeVisible();
  await expect(panel.getByRole('heading')).toHaveText(['Chapter 1', 'Chapter 2', 'Chapter 4']);
  await expect(panel.locator('mark')).toHaveText(Array.from({ length: 5 }, () => 'Veldora'));

  // Too short for the full-text index, and with a reading above it in the book.
  await field.fill('転生');
  await expect(panel.getByText('1 result', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'また転生した者が来た。' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => headings(page)).toContain('Chapter 3');
  await expectFound(page, '転生');

  await pill(page).click();
  await expect.poll(() => headings(page)).toContain('Chapter 2');
  expect((await readerPosition(page)).cfi).toBe(start.cfi);
  await expect(pill(page)).toHaveCount(0);
  expect(await foundPassage(page)).toEqual([]);

  await openSearch(page);
  await panel.getByRole('searchbox').fill('Rimuru');
  await expect(panel.getByText('No results for “Rimuru”.')).toBeVisible();
});

test('finds the first mention without spoilers, and leads there and back', async ({ page }) => {
  await importSeries(page);
  await openFromLibrary(page, VOL_2.title);
  await openChapter(page, 2);
  const start = await readerPosition(page);
  const [untouched] = await savedPlace(page, VOL_1.title);
  expect(untouched).toMatchObject({ location_cfi: null, last_opened_at: null });

  const panel = await lookUpFirstMention(page, 'Veldora');
  await expect(panel.getByText('Searching up to your current spot in Vol. 2, Ch. 2')).toBeVisible();
  await expect(earliest(page)).toContainText('Vol. 1, Ch. 1');
  await expect(earliest(page).locator('blockquote')).toHaveText(
    'The cave was dark. Deep below it, the storm dragon Veldora had been asleep for three hundred years. Nobody remembered why.',
  );
  await expect(firstFive(page).getByRole('listitem')).toHaveText([
    /^Vol\. 1, Ch\. 1/,
    /^Vol\. 1, Ch\. 3/,
    /^Vol\. 2, Ch\. 1/,
    /^Vol\. 2, Ch\. 2“Where is Veldora\?” asked the smith\.$/,
  ]);
  await expect(firstFive(page)).toContainText('3 so far');
  const shown = await panel.innerText();
  for (const spoiler of Object.values(JURA_SPOILERS)) expect(shown).not.toContain(spoiler);
  expect(shown).not.toContain('Vol. 3');
  expect(shown).not.toContain('Ch. 4');

  await button(page, 'Jump to passage').click();
  await expect(pill(page)).toHaveText(`Return to ${VOL_2.title} · Ch. 2`);
  await waitForPage(page);
  await expect.poll(() => headings(page)).toContain('Chapter 1');
  await expectFound(page, 'Veldora');

  // Looking around there does not count as reading.
  await tapPage(page, 0.9);
  await expect.poll(() => foundPassage(page)).toEqual([]);
  await page.waitForTimeout(1500);
  expect(await savedPlace(page, VOL_1.title)).toEqual([untouched]);

  await pill(page).click();
  await waitForPage(page);
  await expect.poll(() => headings(page)).toContain('Chapter 2');
  await expect.poll(async () => (await readerPosition(page)).cfi).toBe(start.cfi);
  await expect(pill(page)).toHaveCount(0);

  // The other book took the place of this one, so there is only one way out.
  await tapPage(page, 0.5);
  await button(page, 'Back to library').click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
});

test('a jump to another volume can become reading that one', async ({ page }) => {
  await importSeries(page);
  await openFromLibrary(page, VOL_2.title);
  await openChapter(page, 2);
  await lookUpFirstMention(page, 'Veldora');
  await firstFive(page).getByRole('button').nth(1).click();
  await waitForPage(page);
  await expect.poll(() => headings(page)).toContain('Chapter 3');
  await button(page, 'Stay here').click();
  await expect(pill(page)).toHaveCount(0);
  await expect
    .poll(() => savedPlace(page, VOL_1.title))
    .toMatchObject([
      { chapter_index: 2, location_cfi: expect.stringContaining('epubcfi') as unknown },
    ]);
});

test('marks what was found while scrolling, and in vertical books', async ({ page }) => {
  await page.goto('/');
  const chapterTexts = [1, 2, 3].map((chapter) =>
    Array.from({ length: 20 }, (_, index) =>
      chapter === 2 && index === 12
        ? '港の奥で、古い鐘が一度だけ鳴った。'
        : `[${chapter}.${index + 1}] 雨の夜、明かりだけが海を照らし、老人は静かに語り始めた。`,
    ),
  );
  await importBooks(page, epubFile('vertical.epub', { ...VERTICAL_BOOK, chapterTexts }));
  await openFromLibrary(page, VERTICAL_BOOK.title);
  const jump = async () => {
    const panel = await openSearch(page);
    await panel.getByRole('searchbox').fill('古い鐘');
    await panel.getByRole('button', { name: '古い鐘' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expectFound(page, '古い鐘');
  };
  await jump();
  await pill(page).click();
  await expect.poll(() => foundPassage(page)).toEqual([]);

  await tapPage(page, 0.5);
  await button(page, 'Reading settings').click();
  await page.getByRole('tab', { name: 'Reading Mode' }).click();
  await page.getByRole('dialog').getByText('Continuous Scroll', { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await tapPage(page, 0.5);
  await expect(button(page, 'Back to library')).toBeHidden();
  await jump();
});

test('short names are found as words, and up to the page that is open', async ({ page }) => {
  await importSeries(page);
  await openFromLibrary(page, VOL_2.title);
  const panel = await openSearch(page);
  await page.getByRole('tab', { name: 'First mention' }).click();
  const mentions = dialog(page, 'First mention');
  await mentions.getByRole('searchbox').fill('Al');
  // Neither "Half" nor "also", which come before it.
  await expect(earliest(page)).toContainText('Vol. 1, Ch. 2');
  await expect(earliest(page).locator('mark')).toHaveText('Al');
  await mentions.getByRole('searchbox').fill('council');
  await expect(mentions.getByText('“council” doesn’t appear before this spot.')).toBeVisible();
  // Both tabs are about the same word.
  await page.getByRole('tab', { name: 'Search' }).click();
  await expect(panel.getByRole('searchbox')).toHaveValue('council');
  await expect(panel.getByText('1 result', { exact: true })).toBeVisible();
});

test('pins a name to the glossary, where it can be changed and deleted', async ({ page }) => {
  await importSeries(page);
  await openFromLibrary(page, VOL_2.title);
  await openChapter(page, 2);
  await lookUpFirstMention(page, 'Veldora');
  await button(page, 'Pin to Series Glossary').click();
  const form = page.getByRole('form', { name: 'Pin to Series Glossary' });
  await expect(form.getByLabel('Term')).toHaveValue('Veldora');
  await expect(form.getByLabel('Description')).toHaveValue(
    'Deep below it, the storm dragon Veldora had been asleep for three hundred years.',
  );
  await form.getByLabel('Description').fill('The storm dragon under the village.');
  await form.getByRole('button', { name: 'Pin', exact: true }).click();
  await expect(page.getByText('Pinned “Veldora”.')).toBeVisible();

  await page.reload();
  await waitForPage(page);
  // The panel is a part of the address, and may still be open.
  if ((await page.getByRole('dialog').count()) === 0) await openSearch(page);
  await page.getByRole('tab', { name: 'Glossary' }).click();
  const card = page.getByRole('article', { name: 'Veldora' });
  await expect(card).toContainText('The storm dragon under the village.');
  await expect(card.getByRole('button', { name: VOL_1.title })).toBeVisible();

  await card.getByRole('button', { name: 'Edit entry' }).click();
  const glossary = dialog(page, 'Series glossary');
  await glossary.getByLabel('Term').fill('Veldora Tempest');
  await glossary.getByLabel('Description').fill('Plays chess.');
  await glossary.getByRole('button', { name: 'Done' }).click();
  const changed = page.getByRole('article', { name: 'Veldora Tempest' });
  await expect(changed).toContainText('Plays chess.');

  await changed.getByRole('button', { name: 'Delete entry' }).click();
  await expect(glossary.getByText('Nothing pinned yet.')).toBeVisible();
  await button(page, 'Undo').click();
  await expect(changed).toContainText('Plays chess.');

  await changed.getByRole('button', { name: VOL_1.title }).click();
  await expect(pill(page)).toHaveText(`Return to ${VOL_2.title} · Ch. 2`);
  await waitForPage(page);
  await expect.poll(() => headings(page)).toContain('Chapter 1');

  await openSearch(page);
  await page.getByRole('tab', { name: 'Glossary' }).click();
  await changed.getByRole('button', { name: 'Delete entry' }).click();
  await expect(glossary.getByText('Nothing pinned yet.')).toBeVisible();
  expect(await runSql(page, 'query', 'SELECT * FROM series_glossary')).toEqual([]);
});

test('offers a series for the first entry of a book without one', async ({ page }) => {
  await page.goto('/');
  await importBooks(page, epubFile('jura.epub', VOL_1));
  await openFromLibrary(page, VOL_1.title);
  await lookUpFirstMention(page, 'Veldora');
  await expect(earliest(page)).toContainText('This is the first time “Veldora” is mentioned.');
  await expect(button(page, 'Jump to passage')).toHaveCount(0);
  await button(page, 'Pin to Series Glossary').click();
  await expect(page.getByLabel('Series', { exact: true })).toHaveValue(VOL_1.title);
  await page.getByLabel('Series', { exact: true }).fill('Chronicles of Jura');
  await button(page, 'Create series and pin').click();
  await expect(page.getByText('Pinned “Veldora”.')).toBeVisible();
  await page.getByRole('tab', { name: 'Glossary' }).click();
  await expect(page.getByRole('article', { name: 'Veldora' })).toBeVisible();
  expect(
    await runSql(
      page,
      'query',
      'SELECT name, series_index FROM books JOIN series ON series.id = series_id',
    ),
  ).toEqual([{ name: 'Chronicles of Jura', series_index: null }]);
});

test('search still works after an earlier volume was deleted', async ({ page }) => {
  await importSeries(page);
  await whenIndexed(page, 3);
  await allBooks(page)
    .getByRole('button', { name: `Actions for ${VOL_1.title}` })
    .click();
  await button(page, 'Remove from library').click();
  await button(page, /^Remove$/).click();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(2);

  await openFromLibrary(page, VOL_2.title);
  await openChapter(page, 2);
  await lookUpFirstMention(page, 'Veldora');
  await expect(earliest(page)).toContainText('Vol. 2, Ch. 1');
  await page.getByRole('tab', { name: 'Search' }).click();
  await expect(dialog(page, 'Search').getByText('5 results')).toBeVisible();
  // Throws if the index and the text do not fit together.
  await runSql(
    page,
    'execute',
    "INSERT INTO book_text_fts (book_text_fts, rank) VALUES ('integrity-check', 1)",
  );
});

test('reading goes on while a long book is being prepared', async ({ page }) => {
  await page.goto('/');
  await importBooks(page, epubFile('long.epub', { title: 'Long', chapters: 250 }));
  await openFromLibrary(page, 'Long');
  const start = await readerPosition(page);
  for (let turn = 0; turn < 3; turn += 1) await tapPage(page, 0.9);
  await expect.poll(async () => (await readerPosition(page)).cfi).not.toBe(start.cfi);
  const panel = await openSearch(page);
  await panel.getByRole('searchbox').fill('250.30');
  await expect(panel.getByText('1 result', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByRole('progressbar')).toHaveCount(0);
});
