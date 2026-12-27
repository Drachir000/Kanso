import type { Page } from '@playwright/test';
import { JAPANESE_BOOK, VERTICAL_BOOK } from '../fixtures/synthetic-epub';
import {
  chapterFrame,
  chapterFrames,
  chapterStyle,
  epubFile,
  importBooks,
  openFromLibrary,
  readerPosition,
  tapPage,
  visibleParagraphs,
  waitForPage,
} from './book-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

test.use({ trace: BOOK_TRACE, viewport: { width: 412, height: 915 }, hasTouch: true });

const ENGLISH = 'The Quiet Harbour';
const JAPANESE = VERTICAL_BOOK.title;

async function importAndOpen(page: Page, options?: Parameters<typeof epubFile>[1]): Promise<void> {
  await page.goto('/');
  await importBooks(page, epubFile('book.epub', options));
  await openFromLibrary(page, options?.title ?? ENGLISH);
}

const options = (page: Page) => page.getByRole('dialog', { name: 'Reading settings' });

async function openOptions(page: Page): Promise<void> {
  await tapPage(page, 0.5);
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await expect(options(page)).toBeVisible();
  await options(page).getByRole('tab', { name: 'Reading Mode' }).click();
}

async function closeOptions(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(options(page)).toHaveCount(0);
  // The browser goes back in its history a moment later. A reload before that would interrupt it.
  const panel = () => page.evaluate(() => (history.state as { panel?: unknown } | null)?.panel);
  await expect.poll(panel).toBeUndefined();
}

/** Picks an option and closes the panel and the controls again. */
async function choose(page: Page, option: string): Promise<void> {
  await openOptions(page);
  await options(page).getByText(option, { exact: true }).click();
  await expect(options(page).getByRole('radio', { name: option, exact: true })).toBeChecked();
  await closeOptions(page);
  await tapPage(page, 0.5);
  await expect(page.getByRole('button', { name: 'Reading settings' })).toBeHidden();
  // A new mode builds all pages again, and for a moment there are none.
  await waitForPage(page);
}

const firstParagraph = async (page: Page) => (await visibleParagraphs(page))[0];

const writingMode = async (page: Page) => (await chapterStyle(page))?.writingMode;

test('scrolls from chapter to chapter and resumes exactly there', async ({ page }) => {
  await importAndOpen(page, { paragraphsPerChapter: 12 });
  await choose(page, 'Continuous Scroll');
  expect(await firstParagraph(page)).toBe('[1.1]');

  // Past the end of chapter 1 without a stop: for a moment, both chapters are visible.
  await page.mouse.move(200, 450);
  let sawBoth = false;
  for (let i = 0; i < 30 && !(await firstParagraph(page))?.startsWith('[2.'); i += 1) {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(50);
    const chapters = new Set((await visibleParagraphs(page)).map((marker) => marker[1]));
    sawBoth ||= chapters.has('1') && chapters.has('2');
  }
  expect(sawBoth).toBe(true);
  await page.mouse.wheel(0, 300);
  const left = await readerPosition(page);
  expect(left.paragraphs[0]).toMatch(/^\[2\./);

  await page.reload();
  await waitForPage(page);
  expect(await readerPosition(page)).toEqual(left);

  // And back up into chapter 1, at its end and not at its start.
  await page.mouse.move(200, 450);
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, -300);
      return firstParagraph(page);
    })
    .toMatch(/^\[1\.(8|9|10|11|12)\]/);
});

test('taps and arrow keys scroll by almost a screen', async ({ page }) => {
  await importAndOpen(page);
  await choose(page, 'Continuous Scroll');
  const start = await readerPosition(page);
  await tapPage(page, 0.9);
  const next = await readerPosition(page);
  expect(next.paragraphs[0]).not.toBe(start.paragraphs[0]);
  // A little of the previous screen stays visible.
  expect(next.paragraphs[0]).toBe(start.paragraphs.at(-1));
  await page.keyboard.press('ArrowLeft');
  expect(await readerPosition(page)).toEqual(start);
  await page.keyboard.press('ArrowRight');
  expect(await readerPosition(page)).toEqual(next);
  await tapPage(page, 0.1);
  expect(await readerPosition(page)).toEqual(start);

  // The usual scrolling keys work, too, with the focus in the chapter as well as after opening.
  for (const key of ['Space', 'PageDown']) {
    await page.keyboard.press(key);
    await expect.poll(() => firstParagraph(page)).not.toBe(start.paragraphs[0]);
    await page.keyboard.press(`Shift+${key}`.replace('Shift+PageDown', 'PageUp'));
    await expect.poll(() => firstParagraph(page)).toBe(start.paragraphs[0]);
  }
  await page.reload();
  await waitForPage(page);
  await page.keyboard.press('Space');
  await expect.poll(() => firstParagraph(page)).not.toBe(start.paragraphs[0]);
});

test('reads vertical Japanese books from right to left', async ({ page }) => {
  await importAndOpen(page, VERTICAL_BOOK);
  expect(await writingMode(page)).toBe('vertical-rl');
  const first = await readerPosition(page);
  expect(first.paragraphs[0]).toBe('[1.1]');

  await tapPage(page, 0.1);
  const second = await readerPosition(page);
  expect(second.paragraphs[0]).not.toBe(first.paragraphs[0]);
  await page.keyboard.press('ArrowLeft');
  const third = await readerPosition(page);
  expect(third.paragraphs[0]).not.toBe(second.paragraphs[0]);
  await page.keyboard.press('ArrowRight');
  expect(await readerPosition(page)).toEqual(second);
  await tapPage(page, 0.9);
  expect(await readerPosition(page)).toEqual(first);
});

test('remembers another writing mode for one book only', async ({ page }) => {
  await importAndOpen(page, VERTICAL_BOOK);
  await tapPage(page, 0.1);
  const position = await readerPosition(page);
  await openOptions(page);
  const auto = options(page).getByRole('radio', { name: 'Auto · Vertical' });
  await expect(auto).toBeChecked();
  await closeOptions(page);
  await tapPage(page, 0.5);

  await choose(page, 'Horizontal (LTR)');
  expect(await writingMode(page)).toBe('horizontal-tb');
  // Forward is on the right now.
  const before = await firstParagraph(page);
  await tapPage(page, 0.9);
  await expect.poll(() => firstParagraph(page)).not.toBe(before);
  await tapPage(page, 0.1);
  await expect.poll(() => firstParagraph(page)).toBe(before);

  await page.reload();
  await waitForPage(page);
  expect(await writingMode(page)).toBe('horizontal-tb');

  // Another book is not affected.
  await page.goBack();
  await importBooks(page, epubFile('other.epub', { ...VERTICAL_BOOK, title: '別の本' }));
  await openFromLibrary(page, '別の本');
  expect(await writingMode(page)).toBe('vertical-rl');

  await page.goBack();
  await openFromLibrary(page, JAPANESE);
  await openOptions(page);
  await options(page).getByText('Auto · Vertical').click();
  await expect.poll(() => writingMode(page)).toBe('vertical-rl');
  expect((await readerPosition(page)).paragraphs.length).toBeGreaterThan(0);
  expect(position.paragraphs.length).toBeGreaterThan(0);
});

test('shows vertical books in horizontal lines only while scrolling', async ({ page }) => {
  await importAndOpen(page, VERTICAL_BOOK);
  await openOptions(page);
  await options(page).getByText('Continuous Scroll').click();
  await expect(options(page).getByText(/shown in horizontal lines while scrolling/)).toBeVisible();
  await expect.poll(() => writingMode(page)).toBe('horizontal-tb');
  await closeOptions(page);
  await page.reload();
  await waitForPage(page);
  expect(await writingMode(page)).toBe('horizontal-tb');

  // Books with horizontal text keep their pages.
  await page.goBack();
  await importBooks(page, epubFile('english.epub'));
  await openFromLibrary(page, ENGLISH);
  await openOptions(page);
  await expect(options(page).getByRole('radio', { name: 'Paginated' })).toBeChecked();
  await closeOptions(page);
  await page.goBack();

  await openFromLibrary(page, JAPANESE);
  await choose(page, 'Paginated');
  expect(await writingMode(page)).toBe('vertical-rl');
});

for (const [name, book] of [
  ['horizontal', JAPANESE_BOOK],
  ['vertical', VERTICAL_BOOK],
] as const) {
  test(`dims and hides the furigana of a ${name} book without moving the text`, async ({
    page,
  }) => {
    await importAndOpen(page, book);
    await page.keyboard.press(book === VERTICAL_BOOK ? 'ArrowLeft' : 'ArrowRight');
    const position = await readerPosition(page);
    const reading = () =>
      chapterFrame(page).evaluate(() => {
        const element = document.querySelector('ruby rt') ?? document.body;
        const { opacity, visibility, display } = getComputedStyle(element);
        const text = document.querySelector('#p20')?.getBoundingClientRect();
        return {
          opacity,
          visibility,
          display,
          text: [text?.x, text?.y, text?.width, text?.height],
        };
      });
    const shown = await reading();
    expect(shown).toMatchObject({ opacity: '1', visibility: 'visible' });
    // Only readings that the book itself contains, each exactly once.
    const count = () => chapterFrame(page).evaluate(() => document.querySelectorAll('rt').length);
    expect(await count()).toBe(90);

    await openOptions(page);
    await options(page).getByText('Dim').click();
    await expect.poll(async () => (await reading()).opacity).toBe('0.4');
    expect(await reading()).toEqual({ ...shown, opacity: '0.4' });
    await options(page).getByText('Hide').click();
    await expect.poll(async () => (await reading()).visibility).toBe('hidden');
    expect(await reading()).toEqual({ ...shown, visibility: 'hidden' });
    expect(await readerPosition(page)).toEqual(position);
    await closeOptions(page);

    await page.reload();
    await waitForPage(page);
    expect((await reading()).visibility).toBe('hidden');
    expect(await readerPosition(page)).toEqual(position);
    await openOptions(page);
    await options(page).getByText('Show', { exact: true }).click();
    await expect.poll(reading).toEqual(shown);
    expect(await count()).toBe(90);
  });
}

test('opens the options over the page and closes them before the book', async ({ page }) => {
  await importAndOpen(page);
  await page.keyboard.press('ArrowRight');
  const before = await readerPosition(page);
  await openOptions(page);
  expect(await readerPosition(page)).toEqual(before);
  await closeOptions(page);
  await expect(page).toHaveURL(/#\/read\//);
  expect(await readerPosition(page)).toEqual(before);

  await page.getByRole('button', { name: 'Reading settings' }).click();
  await expect(options(page)).toBeVisible();
  await page.goBack();
  await expect(options(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/read\//);
  expect(await readerPosition(page)).toEqual(before);

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
});

test('trying out reading modes never changes the progress', async ({ page }) => {
  await importAndOpen(page);
  for (const pagesTurned of [0, 2]) {
    for (let i = 0; i < pagesTurned; i += 1) {
      await page.keyboard.press('ArrowRight');
      await readerPosition(page);
    }
    const before = await readerPosition(page);
    await openOptions(page);
    for (const option of [
      'Continuous Scroll',
      'RTL',
      'Vertical',
      'Horizontal (LTR)',
      'Auto · Horizontal',
      'Paginated',
    ]) {
      await options(page).getByText(option, { exact: true }).click();
      await page.waitForTimeout(100);
    }
    await closeOptions(page);
    await tapPage(page, 0.5);
    // Leaves after the delay for saving, so a wrong position would have been stored.
    expect(await readerPosition(page)).toEqual(before);
    await page.reload();
    await waitForPage(page);
    expect(await readerPosition(page)).toEqual(before);
  }
  expect(chapterFrames(page)).toHaveLength(1);
});
