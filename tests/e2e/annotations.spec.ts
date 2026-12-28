import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { VERTICAL_BOOK } from '../fixtures/synthetic-epub';
import {
  dragMouse,
  drawnHighlights,
  epubFile,
  importBooks,
  linesOf,
  openFromLibrary,
  positionInBook,
  readerPosition,
  selectInBook,
  tapPage,
  visibleParagraphs,
  waitForPage,
} from './book-helpers';
import {
  chooseMode,
  expectPages,
  hideControls,
  openComic,
  PHONE,
  readerComic,
  showControls,
} from './comic-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/* Bookmarks, highlights, notes and the way back after a jump. Also runs on the production bundle. */
test.use({ trace: BOOK_TRACE, viewport: PHONE, hasTouch: true });

const TITLE = 'The Quiet Harbour';
const PASSAGE = 'nobody in the house had slept. Rain ran down the window in slow lines';
/** On two lines, and without readings, so that its place on the page is easy to find. */
const VERTICAL_PASSAGE =
  '雨の夜、明かりだけが海を照らし、老人は静かに語り始めた。波の音は遠く、町は眠っていた。子供たちは窓から外を眺めていた。やがて東の空が白み、最初の船が港を出ていった。';

const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const controls = (page: Page) => button(page, 'Back to library');
const selectionMenu = (page: Page) => page.getByRole('toolbar', { name: 'Selected text' });
const pill = (page: Page) => button(page, /^Return to /);
const firstParagraph = async (page: Page) => (await visibleParagraphs(page))[0];

async function openBook(page: Page, options?: Parameters<typeof epubFile>[1]): Promise<void> {
  await page.goto('/');
  await importBooks(page, epubFile('harbour.epub', options));
  await openFromLibrary(page, options?.title ?? TITLE);
}

async function openDrawer(page: Page, tab?: 'Bookmarks' | 'Notebook') {
  await tapPage(page, 0.5);
  await button(page, 'Table of contents').click();
  if (tab) await page.getByRole('tab', { name: tab }).click();
  const drawer = dialog(page, tab ?? 'Table of contents');
  await expect(drawer).toBeVisible();
  return drawer;
}

async function jumpToChapter(page: Page, number: number): Promise<void> {
  const drawer = await openDrawer(page);
  await drawer.getByRole('button', { name: `Chapter ${number}`, exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => firstParagraph(page)).toBe(`[${number}.1]`);
}

async function selectText(page: Page, text: string, until?: string): Promise<void> {
  await selectInBook(page, text, until);
  await expect(selectionMenu(page)).toBeVisible();
}

async function addHighlight(page: Page, text: string, color: string): Promise<void> {
  await selectText(page, text);
  await selectionMenu(page).getByRole('button', { name: color }).click();
  await expect(selectionMenu(page)).toHaveCount(0);
}

const colorsOnPage = async (page: Page) =>
  (await drawnHighlights(page)).map((highlight) => highlight.color);

/** Taps the first line of the first highlight. */
async function tapHighlight(page: Page): Promise<void> {
  const [highlight] = await drawnHighlights(page);
  const [line] = highlight?.lines ?? [];
  if (!line) throw new Error('There is no highlight');
  await page.touchscreen.tap(line.x + line.width / 2, line.y + line.height / 2);
}

async function chooseFlow(page: Page, flow: 'Continuous Scroll' | 'Paginated'): Promise<void> {
  await tapPage(page, 0.5);
  await button(page, 'Reading settings').click();
  await page.getByRole('tab', { name: 'Reading Mode' }).click();
  await page.getByRole('dialog').getByText(flow, { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await tapPage(page, 0.5);
  await expect(controls(page)).toBeHidden();
}

/** Whether something is completely on the screen, with some space to the edges. */
async function expectOnScreen(page: Page, locator: Locator): Promise<void> {
  const space = 8;
  const { width, height } = page.viewportSize() ?? PHONE;
  const box = await locator.boundingBox();
  if (!box) throw new Error('It is not visible');
  expect(box.x).toBeGreaterThanOrEqual(space);
  expect(box.y).toBeGreaterThanOrEqual(space);
  expect(box.x + box.width).toBeLessThanOrEqual(width - space);
  expect(box.y + box.height).toBeLessThanOrEqual(height - space);
}

test('a labelled bookmark leads to its page, and the way back is one tap', async ({ page }) => {
  await openBook(page);
  await jumpToChapter(page, 2);
  const bookmarked = await readerPosition(page);

  await tapPage(page, 0.5);
  await button(page, 'Add bookmark').click();
  // It is saved already. The label is only an offer.
  await expect(button(page, 'Edit bookmark')).toBeVisible();
  const label = dialog(page, 'Bookmark').getByRole('textbox', { name: 'Label' });
  await expect(label).not.toBeFocused();
  await label.fill('Harvest Festival begins');
  await label.press('Enter');
  await expect(dialog(page, 'Bookmark')).toHaveCount(0);
  await tapPage(page, 0.5);
  await expect(controls(page)).toBeHidden();

  await jumpToChapter(page, 5);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => firstParagraph(page)).not.toBe('[5.1]');
  const left = await readerPosition(page);
  await tapPage(page, 0.5);
  await expect(button(page, 'Add bookmark')).toBeVisible();
  await tapPage(page, 0.5);

  const drawer = await openDrawer(page, 'Bookmarks');
  await expect(drawer.getByRole('listitem')).toContainText('Chapter 2');
  await expect(drawer.getByRole('listitem')).toContainText('The lamp was still burning');
  await drawer.getByRole('button', { name: /^Harvest Festival begins/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => firstParagraph(page)).toBe('[2.1]');
  expect((await readerPosition(page)).paragraphs).toEqual(bookmarked.paragraphs);

  await expect(pill(page)).toHaveText('Return to Ch. 5');
  await expectOnScreen(page, pill(page));
  await pill(page).click();
  await expect.poll(() => firstParagraph(page)).toBe(left.paragraphs[0]);
  expect((await readerPosition(page)).paragraphs).toEqual(left.paragraphs);
  await expect(controls(page)).toBeHidden();

  await page.reload();
  await waitForPage(page);
  // The way back belongs to this visit, the bookmark to the book.
  await expect(pill(page)).toHaveCount(0);
  const reloaded = await openDrawer(page, 'Bookmarks');
  await expect(reloaded.getByRole('listitem')).toHaveCount(1);
  await expect(reloaded.getByRole('listitem')).toContainText('Harvest Festival begins');
});

test('bookmarks can be renamed, deleted and brought back', async ({ page }) => {
  await openBook(page);
  await tapPage(page, 0.5);
  await button(page, 'Add bookmark').click();
  // Reading on is enough to close the label.
  await page.keyboard.press('ArrowRight');
  await expect(dialog(page, 'Bookmark')).toHaveCount(0);
  await expect.poll(() => firstParagraph(page)).not.toBe('[1.1]');

  const drawer = await openDrawer(page, 'Bookmarks');
  await drawer.getByRole('button', { name: 'Edit label' }).click();
  await drawer.getByRole('textbox', { name: 'Label' }).fill('港の朝');
  await drawer.getByRole('textbox', { name: 'Label' }).press('Enter');
  await expect(drawer.getByRole('listitem')).toContainText('港の朝');

  await drawer.getByRole('button', { name: 'Delete bookmark' }).click();
  await expect(drawer.getByRole('listitem')).toHaveCount(0);
  await expect(drawer).toContainText('No bookmarks yet.');
  await drawer.getByRole('button', { name: 'Undo' }).click();
  await expect(drawer.getByRole('listitem')).toContainText('港の朝');
});

test('comic pages can be bookmarked, too', async ({ page }) => {
  await openComic(page, readerComic('Tide Tables'), 'Tide Tables');
  await page.keyboard.press('ArrowLeft');
  await expectPages(page, [1]);
  await showControls(page);
  await button(page, 'Add bookmark').click();
  await dialog(page, 'Bookmark').getByRole('textbox', { name: 'Label' }).fill('The storm');
  // Any way of closing it saves the label.
  await page.keyboard.press('Escape');
  await expect(dialog(page, 'Bookmark')).toHaveCount(0);

  const slider = page.getByRole('slider', { name: 'Page' });
  await slider.fill('8');
  await slider.dispatchEvent('change');
  await expectPages(page, [7]);
  await expect(button(page, 'Add bookmark')).toBeVisible();

  await button(page, 'Bookmarks').click();
  const drawer = dialog(page, 'Bookmarks');
  await expect(drawer.getByRole('listitem')).toContainText('Page 2');
  await expect(drawer.getByRole('tab')).toHaveCount(0);
  await drawer.getByRole('button', { name: /^The storm/ }).click();
  await expectPages(page, [1]);
  await expect(pill(page)).toHaveText('Return to Page 8');
  await expectOnScreen(page, pill(page));
  await pill(page).click();
  await expectPages(page, [7]);
  await expect(pill(page)).toHaveCount(0);

  await page.reload();
  await expectPages(page, [7]);
  await showControls(page);
  await button(page, 'Bookmarks').click();
  await expect(drawer.getByRole('listitem')).toContainText('The storm');
});

test('the way back leads into the middle of a long comic strip', async ({ page }) => {
  await openComic(page, readerComic('Tide Tables'), 'Tide Tables');
  await showControls(page);
  await button(page, 'Add bookmark').click();
  await page.keyboard.press('Escape');
  await hideControls(page);
  // Two quick taps would open the page on the whole screen.
  await page.waitForTimeout(400);
  await chooseMode(page, 'Webtoon');

  const area = page.getByRole('group', { name: 'Pages' });
  const offset = () => area.evaluate((element) => element.scrollTop);
  await area.evaluate((element) => element.scrollTo({ top: 2345 }));
  await page.waitForTimeout(400);
  const before = await offset();
  await showControls(page);
  await button(page, 'Bookmarks').click();
  await dialog(page, 'Bookmarks')
    .getByRole('button', { name: /^Page 1/ })
    .click();
  await expect.poll(offset).toBeLessThan(10);
  await pill(page).click();
  await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThan(3);
});

test('a highlight with a note survives a reload and continuous scrolling', async ({ page }) => {
  await openBook(page);
  const start = await readerPosition(page);
  await selectText(page, PASSAGE);
  await expectOnScreen(page, selectionMenu(page));
  // Five colours, a translation, a note and a copy. This is too long for a dictionary or a search.
  await expect(selectionMenu(page).getByRole('button')).toHaveCount(8);
  await selectionMenu(page).getByRole('button', { name: 'Highlight and add note' }).click();

  const editor = dialog(page, 'Highlight');
  await expect(editor.getByRole('textbox', { name: 'Note' })).toBeFocused();
  await expectOnScreen(page, editor);
  await editor.getByRole('textbox', { name: 'Note' }).fill('Who kept the lamp?\nCompare ch. 4');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expect(editor).toHaveCount(0);

  const expectDrawn = async (color: string) => {
    await expect.poll(() => colorsOnPage(page)).toEqual([color]);
    const [highlight] = await drawnHighlights(page);
    expect(highlight?.lines.length).toBeGreaterThan(1);
    expect(highlight?.lines).toEqual(await linesOf(page, PASSAGE));
  };
  await expectDrawn('amber');
  expect(await readerPosition(page)).toEqual(start);

  await page.reload();
  await waitForPage(page);
  await expectDrawn('amber');

  await chooseFlow(page, 'Continuous Scroll');
  await waitForPage(page);
  await expectDrawn('amber');

  // One tap opens it, and does nothing else.
  await tapHighlight(page);
  await expect(editor.getByRole('textbox', { name: 'Note' })).toHaveValue(
    'Who kept the lamp?\nCompare ch. 4',
  );
  await expect(controls(page)).toBeHidden();
  await editor.getByRole('button', { name: 'Blue' }).click();
  await expectDrawn('blue');
  await editor.getByRole('textbox', { name: 'Note' }).fill('The keeper’s daughter');
  await tapPage(page, 0.5, 0.95);
  await expect(editor).toHaveCount(0);
  await expect(controls(page)).toBeHidden();

  await chooseFlow(page, 'Paginated');
  await waitForPage(page);
  await expectDrawn('blue');
  await tapHighlight(page);
  await expect(editor.getByRole('textbox', { name: 'Note' })).toHaveValue('The keeper’s daughter');
  await editor.getByRole('textbox', { name: 'Note' }).fill('The keeper himself');
  await editor.getByRole('button', { name: 'Delete highlight' }).click();
  await expect.poll(() => colorsOnPage(page)).toEqual([]);
  await button(page, 'Undo').click();
  await expectDrawn('blue');
  await tapHighlight(page);
  await expect(editor.getByRole('textbox', { name: 'Note' })).toHaveValue('The keeper himself');
  expect(await firstParagraph(page)).toBe('[1.1]');
});

test('a highlight made while scrolling is also there on pages', async ({ page }) => {
  await openBook(page);
  await chooseFlow(page, 'Continuous Scroll');
  await waitForPage(page);
  await addHighlight(page, PASSAGE, 'Purple');
  await expect.poll(() => colorsOnPage(page)).toEqual(['purple']);
  await chooseFlow(page, 'Paginated');
  await waitForPage(page);
  await expect.poll(() => colorsOnPage(page)).toEqual(['purple']);
  expect((await drawnHighlights(page))[0]?.lines).toEqual(await linesOf(page, PASSAGE));
});

test('highlights work in vertical books, on pages and while scrolling', async ({ page }) => {
  await openBook(page, { ...VERTICAL_BOOK, filler: VERTICAL_PASSAGE });
  await selectText(page, VERTICAL_PASSAGE);
  await expectOnScreen(page, selectionMenu(page));
  await selectionMenu(page).getByRole('button', { name: 'Green' }).click();
  const expectDrawn = async () => {
    await expect.poll(() => colorsOnPage(page)).toEqual(['green']);
    const [highlight] = await drawnHighlights(page);
    expect(highlight?.lines.length).toBeGreaterThan(1);
    expect(highlight?.lines).toEqual(await linesOf(page, VERTICAL_PASSAGE));
  };
  await expectDrawn();
  await page.reload();
  await waitForPage(page);
  await expectDrawn();
  await chooseFlow(page, 'Continuous Scroll');
  await waitForPage(page);
  await expectDrawn();
  await tapHighlight(page);
  await expect(dialog(page, 'Highlight')).toBeVisible();
  await expect(controls(page)).toBeHidden();
});

test('highlights take on the colours of every theme', async ({ page }) => {
  await openBook(page);
  await addHighlight(page, PASSAGE, 'Amber');
  await tapPage(page, 0.5);
  await button(page, 'Reading settings').click();
  const looks = [];
  for (const theme of ['Paper Light', 'Warm Sepia', 'Dark Gray', 'OLED Black']) {
    await page.getByRole('dialog').getByText(theme, { exact: true }).click();
    await expect(page.getByRole('radio', { name: theme })).toBeChecked();
    const [highlight] = await drawnHighlights(page);
    looks.push([highlight?.blendMode, highlight?.fill]);
  }
  expect(looks).toEqual([
    ['multiply', 'rgb(255, 224, 138)'],
    ['multiply', 'rgb(255, 224, 138)'],
    ['screen', 'rgb(90, 66, 0)'],
    ['screen', 'rgb(90, 66, 0)'],
  ]);
});

test('the notebook filters, jumps and exports', async ({ page }) => {
  await openBook(page);
  await addHighlight(page, PASSAGE, 'Amber');
  await jumpToChapter(page, 3);
  await expect(pill(page)).toHaveText('Return to Ch. 1');
  await button(page, 'Stay here').click();
  await expect(pill(page)).toHaveCount(0);
  await selectText(page, 'The lamp was still burning');
  await selectionMenu(page).getByRole('button', { name: 'Blue' }).click();
  await expect.poll(() => colorsOnPage(page)).toEqual(['blue']);
  await tapHighlight(page);
  await dialog(page, 'Highlight').getByRole('textbox').fill('A *second* lamp?');
  await page.keyboard.press('Escape');
  const left = await readerPosition(page);

  const drawer = await openDrawer(page, 'Notebook');
  const entries = drawer.getByRole('listitem');
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toContainText(PASSAGE);
  await expect(entries.nth(1)).toContainText('A *second* lamp?');
  await expect(drawer.getByRole('heading')).toHaveText(['Chapter 1', 'Chapter 3']);

  const filter = drawer.getByRole('group', { name: 'Show highlights' });
  await filter.getByRole('button', { name: 'Blue' }).click();
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText('The lamp was still burning');
  await filter.getByRole('button', { name: 'All' }).click();
  await expect(entries).toHaveCount(2);

  await entries.nth(0).getByRole('button', { name: 'Add note' }).click();
  await entries.nth(0).getByRole('textbox', { name: 'Note' }).fill('Night of the storm');
  await entries.nth(0).getByRole('button', { name: 'Pink' }).click();
  await entries.nth(0).getByRole('button', { name: 'Done' }).click();
  await expect(entries.nth(0)).toContainText('Night of the storm');

  const downloading = page.waitForEvent('download');
  await drawer.getByRole('button', { name: 'Export Markdown' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^The Quiet Harbour .*\.md$/);
  const markdown = await readFile(await download.path(), 'utf8');
  expect(markdown).toContain(`# ${TITLE}\n\nBy Ada Example\n`);
  expect(markdown).toContain(`### Chapter 1\n\n> ${PASSAGE}\n\n**Note:** Night of the storm\n`);
  expect(markdown).toContain('**Note:** A \\*second\\* lamp?');
  await expect(drawer.getByRole('status')).toContainText('Saved as The Quiet Harbour');

  await entries.nth(0).getByRole('button', { name: PASSAGE }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => firstParagraph(page)).toBe('[1.1]');
  await expect.poll(() => colorsOnPage(page)).toEqual(['pink']);
  await expect(pill(page)).toHaveText('Return to Ch. 3');
  await pill(page).click();
  await expect.poll(() => firstParagraph(page)).toBe('[3.1]');
  expect((await readerPosition(page)).paragraphs).toEqual(left.paragraphs);
});

test('jumps from the table of contents can be undone', async ({ page }) => {
  await openBook(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => firstParagraph(page)).not.toBe('[1.1]');
  const start = await readerPosition(page);
  await jumpToChapter(page, 4);
  await expect(pill(page)).toHaveText('Return to Ch. 1');

  // It stays above the controls.
  await tapPage(page, 0.5);
  await expect(controls(page)).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Position in the book' });
  const [pillBox, sliderBox] = [await pill(page).boundingBox(), await slider.boundingBox()];
  expect((pillBox?.y ?? 0) + (pillBox?.height ?? 0)).toBeLessThan(sliderBox?.y ?? 0);

  await pill(page).click();
  await expect.poll(() => firstParagraph(page)).toBe(start.paragraphs[0]);
  expect((await readerPosition(page)).paragraphs).toEqual(start.paragraphs);
  await expect(pill(page)).toHaveCount(0);

  // Closing the book forgets where it was.
  await jumpToChapter(page, 2);
  await expect(pill(page)).toBeVisible();
  await tapPage(page, 0.5);
  await controls(page).click();
  await openFromLibrary(page, TITLE);
  await expect(pill(page)).toHaveCount(0);
});

test('copies the text without the readings above it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openBook(page);
  // With a real mouse, the focus is inside of the book.
  const line = await positionInBook(page, '[1.1]');
  await dragMouse(page, [line.x - 40, line.y], [line.x + 40, line.y]);
  await selectionMenu(page).getByRole('button', { name: 'Copy' }).click();
  const readClipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(readClipboard).toBe('still burning');

  await openBook(page, VERTICAL_BOOK);
  await selectText(page, 'その村では', '誰も信じなかった。');
  await selectionMenu(page).getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByRole('status')).toContainText('Copied.');
  await expect(selectionMenu(page)).toHaveCount(0);
  await expect.poll(readClipboard).toBe('その村では、転生した者の話を誰も信じなかった。');
  expect(await drawnHighlights(page)).toEqual([]);
});

test('Back and Escape close what is open before leaving the book', async ({ page }) => {
  await openBook(page);
  const start = await readerPosition(page);
  const close = {
    Back: () => page.goBack(),
    Escape: () => page.keyboard.press('Escape'),
  };
  for (const how of ['Back', 'Escape'] as const) {
    await selectText(page, PASSAGE);
    await close[how]();
    await expect(selectionMenu(page)).toHaveCount(0);

    for (const tab of ['Bookmarks', 'Notebook'] as const) {
      await openDrawer(page, tab);
      await close[how]();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await tapPage(page, 0.5);
      await expect(controls(page)).toBeHidden();
    }
  }
  // A tap next to the selection only removes it.
  await selectText(page, PASSAGE);
  await tapPage(page, 0.95, 0.9);
  await expect(selectionMenu(page)).toHaveCount(0);
  await expect(controls(page)).toBeHidden();
  expect(await readerPosition(page)).toEqual(start);

  await page.goBack();
  await expect(button(page, 'Import book')).toBeVisible();
});
