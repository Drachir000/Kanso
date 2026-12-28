import type { Page } from '@playwright/test';
import type { HighlightColor } from '../../src/core/highlight-colors';
import type { ReadingPreferences } from '../../src/core/reading-mode';
import { DEFAULT_CUSTOM_THEME, resolveTheme } from '../../src/core/themes';
import { DEFAULT_PRESETS } from '../../src/core/typography';
import type { HighlightActivation, TextSelection } from '../../src/engines/epub/foliate-wrapper';
import { buildBookStyles } from '../../src/engines/epub/style-injector';
import { createSyntheticEpub, VERTICAL_BOOK } from '../fixtures/synthetic-epub';
import {
  chapterFrame,
  dragMouse,
  drawnHighlights,
  linesOf,
  selectInBook,
  visibleParagraphs,
} from './book-helpers';
import { openBook, switchTo, touchTap } from './engine-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/* Selecting and highlighting text, without the app around it. */
test.use({ viewport: { width: 412, height: 915 }, trace: BOOK_TRACE });

declare global {
  interface Window {
    selections: (TextSelection | null)[];
    activated: HighlightActivation[];
  }
}

const NOVEL = createSyntheticEpub().bytes;
const PASSAGE = 'nobody in the house had slept. Rain ran down the window in slow lines';

const LARGE_TEXT = buildBookStyles({
  theme: resolveTheme('paper', DEFAULT_CUSTOM_THEME),
  furigana: 'show',
  preset: { ...DEFAULT_PRESETS['epub:horizontal'], fontSize: 26 },
  fontStack: 'serif',
});

/** Long enough for several lines, and followed by a word with a reading. */
const VERTICAL_PASSAGE =
  '雨の夜、明かりだけが海を照らし、老人は静かに語り始めた。波の音は遠く、町は眠っていた。子供たちは窓から外を眺めていた。やがて東の空が白み、最初の船が港を出ていった。';
const VERTICAL_NOVEL = createSyntheticEpub({
  ...VERTICAL_BOOK,
  filler: `${VERTICAL_PASSAGE}<ruby>灯台<rt>とうだい</rt></ruby>が見える。`,
}).bytes;

async function open(
  page: Page,
  bytes: Uint8Array,
  preferences: Partial<ReadingPreferences> = {},
): Promise<void> {
  await openBook(page, bytes, undefined, { preferences });
  await page.evaluate(() => {
    window.selections = [];
    window.activated = [];
    window.taps = 0;
    window.reader.onSelectionChange((selection) => window.selections.push(selection));
    window.reader.onHighlightActivate((activation) => window.activated.push(activation));
    window.reader.onTap(() => (window.taps += 1));
    // The app does this for the whole page.
    document.documentElement.style.setProperty('--kanso-highlight-blend', 'multiply');
    document.documentElement.style.setProperty('--kanso-highlight-amber', '#ffe08a');
    document.documentElement.style.setProperty('--kanso-highlight-blue', '#b5dcfa');
  });
}

const lastSelection = (page: Page) => page.evaluate(() => window.selections.at(-1));

async function select(page: Page, text: string, until?: string): Promise<TextSelection> {
  await page.evaluate(() => (window.selections = []));
  await selectInBook(page, text, until);
  await expect.poll(() => lastSelection(page)).toBeTruthy();
  const selection = await lastSelection(page);
  if (!selection) throw new Error('Nothing is selected');
  return selection;
}

/** Highlights text the way the app does: with what the engine said about the selection. */
async function highlight(page: Page, id: string, text: string, color: HighlightColor = 'amber') {
  const { cfiRange, chapterIndex } = await select(page, text);
  await page.evaluate(
    (mark) => {
      window.reader.clearSelection();
      window.reader.addHighlight(mark);
    },
    { id, cfiRange, chapterIndex, color },
  );
}

const summary = async (page: Page) =>
  (await drawnHighlights(page)).map(({ id, color }) => `${id} ${color}`);

const MODES = [
  ['pages', NOVEL, { flow: 'paginated' }, PASSAGE],
  ['continuous scrolling', NOVEL, { flow: 'scrolled' }, PASSAGE],
  ['vertical pages', VERTICAL_NOVEL, { verticalFlow: 'paginated' }, VERTICAL_PASSAGE],
  ['a scrolled vertical book', VERTICAL_NOVEL, { verticalFlow: 'scrolled' }, VERTICAL_PASSAGE],
] as const;

for (const [name, bytes, preferences, text] of MODES) {
  test(`${name}: highlights lie exactly on their text`, async ({ page }) => {
    await open(page, bytes, preferences);
    await highlight(page, 'first', text);
    const [mark] = await drawnHighlights(page);
    expect(mark?.lines).toEqual(await linesOf(page, text));
    expect(mark?.lines.length).toBeGreaterThan(1);
    expect(mark).toMatchObject({
      id: 'first',
      fill: 'rgb(255, 224, 138)',
      blendMode: 'multiply',
    });

    // Larger text moves every line.
    await page.evaluate((styles) => window.reader.setStyles(styles), LARGE_TEXT);
    await expect
      .poll(async () => {
        const [now] = await drawnHighlights(page);
        const expected = await linesOf(page, text);
        const isMoved = JSON.stringify(now?.lines) !== JSON.stringify(mark?.lines);
        return isMoved && JSON.stringify(now?.lines) === JSON.stringify(expected);
      })
      .toBe(true);
  });
}

test('highlights stay when the reading mode changes, and come back with their chapter', async ({
  page,
}) => {
  await open(page, NOVEL);
  await highlight(page, 'first', PASSAGE);
  await switchTo(page, { flow: 'scrolled' });
  await expect.poll(() => summary(page)).toEqual(['first amber']);
  const [scrolled] = await drawnHighlights(page);
  expect(scrolled?.lines).toEqual(await linesOf(page, PASSAGE));

  await highlight(page, 'second', 'The lamp was still burning', 'blue');
  // The renderers draw in the order of the list.
  expect(await summary(page)).toEqual(['first amber', 'second blue']);
  await switchTo(page, { flow: 'paginated' });
  await expect.poll(() => summary(page)).toEqual(['first amber', 'second blue']);

  await page.evaluate(() => window.reader.goTo(3));
  expect(await summary(page)).toEqual([]);
  await page.evaluate(() => window.reader.goTo(0));
  expect(await summary(page)).toEqual(['first amber', 'second blue']);

  await page.evaluate(() => window.reader.removeHighlight('first'));
  expect(await summary(page)).toEqual(['second blue']);
  await page.evaluate(() => window.reader.clearHighlights());
  expect(await summary(page)).toEqual([]);
});

test('a selection made with the mouse is reported once, with its text and place', async ({
  page,
}) => {
  await open(page, NOVEL);
  const [line] = await linesOf(page, PASSAGE);
  if (!line) throw new Error('No text');
  const y = line.y + line.height / 2;
  await dragMouse(page, [line.x, y], [line.x + line.width - 2, y + 60]);
  await expect.poll(() => page.evaluate(() => window.selections.length)).toBe(1);

  const selection = await lastSelection(page);
  expect(selection).toMatchObject({
    chapterIndex: 0,
    chapterTitle: 'Chapter 1',
    canHighlight: true,
  });
  expect(selection?.text).toMatch(/^nobody in the house had slept\. Rain/);
  expect(selection?.cfiRange).toMatch(/^epubcfi\(\/6\/2.*!\/4\/4.*,.*:\d+,.*:\d+\)$/);
  expect(selection?.rect.top).toBeCloseTo(line.y, -1);
  expect(selection?.rect.left).toBeGreaterThanOrEqual(0);
  expect(selection?.rect.right).toBeLessThanOrEqual(412);

  // The next click only removes it. It must not turn the page.
  await page.mouse.click(380, 800);
  await expect.poll(() => lastSelection(page)).toBeNull();
  expect(await page.evaluate(() => window.taps)).toBe(0);
  await page.mouse.click(380, 800);
  expect(await page.evaluate(() => window.taps)).toBe(1);
});

test('a tap next to the page or in another chapter also only removes the selection', async ({
  page,
}) => {
  const isSelected = () =>
    page.evaluate(() => window.selections.at(-1) !== null && window.selections.length > 0);
  await open(page, NOVEL);
  await page.evaluate(() => {
    (document.body.firstElementChild as HTMLElement).style.padding = '40px 0';
    (document.body.firstElementChild as HTMLElement).style.boxSizing = 'border-box';
  });
  await select(page, PASSAGE);
  await page.mouse.click(380, 10);
  expect(await isSelected()).toBe(false);
  expect(await page.evaluate(() => window.taps)).toBe(0);
  await expect
    .poll(() => chapterFrame(page).evaluate(() => getSelection()?.type))
    .not.toBe('Range');

  const short = createSyntheticEpub({ paragraphsPerChapter: 2 }).bytes;
  await open(page, short, { flow: 'scrolled' });
  await select(page, '[1.1] The lamp');
  // A new selection in another chapter replaces the first one.
  const second = await select(page, '[2.1] The lamp');
  expect(second.chapterTitle).toBe('Chapter 2');
  const [other] = await linesOf(page, '[1.2] The lamp');
  await page.mouse.click((other?.x ?? 0) + 20, (other?.y ?? 0) + 10);
  expect(await isSelected()).toBe(false);
  expect(await page.evaluate(() => window.taps)).toBe(0);
});

test('the text of a selection leaves out readings and separates paragraphs', async ({ page }) => {
  await open(page, VERTICAL_NOVEL);
  const { text, rect } = await select(page, '語り始めた。波', '見える。');
  expect(text).toBe(
    '語り始めた。波の音は遠く、町は眠っていた。子供たちは窓から外を眺めていた。やがて東の空が白み、最初の船が港を出ていった。灯台が見える。',
  );
  expect(rect.bottom).toBeLessThanOrEqual(915);

  await open(page, NOVEL);
  const paragraphs = await select(page, 'began to sing.', '[1.2] The lamp');
  expect(paragraphs.text).toBe('began to sing.\n[1.2] The lamp');
});

test('selecting only a reading selects its word', async ({ page }) => {
  await open(page, VERTICAL_NOVEL);
  const { text } = await select(page, 'とうだい');
  expect(text).toBe('灯台');
  expect(await chapterFrame(page).evaluate(() => getSelection()?.anchorNode?.nodeValue)).toBe(
    '灯台',
  );
});

test('the reported place follows the text, until it is out of sight', async ({ page }) => {
  await open(page, NOVEL, { flow: 'scrolled' });
  const { rect } = await select(page, '[1.4] The lamp');
  await page.mouse.move(200, 450);
  await page.mouse.wheel(0, 100);
  await expect
    .poll(async () => Math.round((await lastSelection(page))?.rect.top ?? 0))
    .toBe(Math.round(rect.top - 100));
  await page.mouse.wheel(0, 800);
  await expect.poll(() => lastSelection(page)).toBeNull();

  await open(page, NOVEL);
  await select(page, PASSAGE);
  await page.evaluate(() => window.reader.next());
  await expect.poll(() => lastSelection(page)).toBeNull();
});

test('tapping a highlight opens it instead of turning the page', async ({ page }) => {
  await open(page, NOVEL);
  await highlight(page, 'first', PASSAGE);
  const [line] = await linesOf(page, PASSAGE);
  if (!line) throw new Error('No text');
  // Its last word is in the part of the page that turns it.
  const [x, y] = [line.x + line.width - 5, line.y + line.height / 2];
  const before = await visibleParagraphs(page);
  await page.mouse.click(x, y);
  await touchTap(page, x, y);
  const activated = await page.evaluate(() => window.activated);
  expect(activated.map(({ id }) => id)).toEqual(['first', 'first']);
  expect(activated[0]?.rect.top).toBeCloseTo(line.y, 0);
  expect(await page.evaluate(() => window.taps)).toBe(0);
  expect(await visibleParagraphs(page)).toEqual(before);

  await page.mouse.click(x, 850);
  expect(await page.evaluate(() => window.taps)).toBe(1);
});

test('knows which places are on the screen, and how the page begins', async ({ page }) => {
  for (const preferences of [{ flow: 'paginated' }, { flow: 'scrolled' }] as const) {
    await open(page, NOVEL, preferences);
    expect(await page.evaluate(() => window.reader.getExcerpt())).toMatch(
      /^Chapter 1 \[1\.1\] The lamp was still burning .{60,}…$/,
    );
    const { cfiRange } = await select(page, '[1.3] The lamp');
    const isVisible = () => page.evaluate((cfi) => window.reader.isLocationVisible(cfi), cfiRange);
    expect(await isVisible()).toBe(true);
    await page.evaluate(() => window.reader.next());
    expect(await isVisible()).toBe(false);
    await page.evaluate(() => window.reader.goTo(3));
    expect(await isVisible()).toBe(false);
    await page.evaluate((cfi) => window.reader.goTo(cfi), cfiRange);
    expect(await isVisible()).toBe(true);
    expect(
      await page.evaluate(() => window.reader.isLocationVisible('epubcfi(/6/2!/4/900/1:0)')),
    ).toBe(false);
  }
});

test('pages with a fixed design can be bookmarked and copied from, but not highlighted', async ({
  page,
}) => {
  await open(page, createSyntheticEpub({ fixedPages: true, paragraphsPerChapter: 5 }).bytes);
  const { text, canHighlight } = await select(page, '[1.2] The lamp');
  expect(text).toBe('[1.2] The lamp');
  expect(canHighlight).toBe(false);
  const cfi = (await page.evaluate(() => window.events)).at(-1)?.cfi ?? '';
  const isVisible = () => page.evaluate((at) => window.reader.isLocationVisible(at), cfi);
  expect(await isVisible()).toBe(true);
  await page.evaluate(() => window.reader.goTo(4));
  expect(await isVisible()).toBe(false);
});
