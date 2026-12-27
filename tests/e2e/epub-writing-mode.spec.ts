import type { Page } from '@playwright/test';
import { createSyntheticEpub, JAPANESE_BOOK, VERTICAL_BOOK } from '../fixtures/synthetic-epub';
import {
  chapterFrame,
  chapterFrames,
  chapterStyle,
  paragraphs,
  visibleParagraphs,
} from './book-helpers';
import { events, openBook, settledPosition, switchTo, touchTap } from './engine-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/* Vertical and right-to-left text, without the app around it. */
test.use({ viewport: { width: 412, height: 915 }, trace: BOOK_TRACE });

const layout = async (page: Page) => (await page.evaluate(() => window.layouts)).at(-1);
const chapter = async (page: Page) => (await settledPosition(page)).chapterIndex;

test('detects the direction from the package, the styles and the language', async ({ page }) => {
  const css = (text: string) => ({ styles: { 'main.css': text } });
  const cases = [
    [{}, 'ltr'],
    [{ direction: null }, 'ltr'],
    [{ direction: 'rtl' }, 'rtl'],
    [{ direction: null, language: 'ar' }, 'rtl'],
    [VERTICAL_BOOK, 'vertical-rl'],
    [{ ...VERTICAL_BOOK, direction: null }, 'vertical-rl'],
    // Rules that do not apply to the text as a whole.
    [css('.vrtl { writing-mode: vertical-rl } table td { writing-mode: vertical-rl }'), 'ltr'],
    [css('html { writing-mode: vertical-rl } body { writing-mode: horizontal-tb }'), 'ltr'],
    [css('body { -webkit-writing-mode: vertical-rl }'), 'vertical-rl'],
    [{ chapterHead: '<style>:root { writing-mode: vertical-rl }</style>' }, 'vertical-rl'],
    // Imports that are missing or go round in circles.
    [css('@import "main.css"; @import "gone.css"; body { margin: 0 }'), 'ltr'],
  ] as const;
  for (const [options, expected] of cases) {
    const { bytes } = createSyntheticEpub({ chapters: 2, paragraphsPerChapter: 3, ...options });
    await openBook(page, bytes);
    expect(await layout(page), JSON.stringify(options)).toMatchObject({
      detected: expected,
      direction: expected === 'ltr' ? 'ltr' : 'rtl',
    });
    // Whatever was detected must also be what is on the screen.
    expect((await chapterStyle(page))?.writingMode).toBe(
      expected === 'vertical-rl' ? 'vertical-rl' : 'horizontal-tb',
    );
  }
});

test('shows vertical pages from right to left in a single tier', async ({ page }) => {
  await openBook(page, createSyntheticEpub(VERTICAL_BOOK).bytes);
  expect(await chapterStyle(page)).toEqual({ writingMode: 'vertical-rl', direction: 'ltr' });

  const visible = (await paragraphs(page)).filter(({ isVisible }) => isVisible);
  expect(visible.length).toBeGreaterThan(2);
  expect(visible[0]?.marker).toBe('[1.1]');
  const xs = visible.map(({ x }) => x);
  expect(xs).toEqual(xs.toSorted((a, b) => b - a));
  expect(new Set(visible.map(({ y }) => Math.round(y))).size).toBe(1);

  // Lines use the height of the screen.
  const length = await chapterFrame(page).evaluate(
    () => document.querySelector('p')?.getBoundingClientRect().height,
  );
  expect(length).toBeGreaterThan(600);
});

test('turns vertical pages with horizontal swipes, through chapters and back', async ({ page }) => {
  const { bytes } = createSyntheticEpub({
    ...VERTICAL_BOOK,
    chapters: 3,
    paragraphsPerChapter: 12,
  });
  await openBook(page, bytes, undefined, { animatePageTurns: true });
  const pages = [await visibleParagraphs(page)];
  const swipe = async (from: number, to: number) => {
    const count = (await events(page)).length;
    await touchTap(page, from, 450, to);
    await expect.poll(async () => (await events(page)).length).toBeGreaterThan(count);
    await settledPosition(page);
    return visibleParagraphs(page);
  };

  // The finger pulls the next page over from the left.
  while ((await chapter(page)) < 1) pages.push(await swipe(100, 300));
  pages.push(await swipe(100, 300));
  expect(pages.length).toBeGreaterThan(3);
  const order = pages.flat();
  expect(new Set(order).size).toBe(order.length);
  for (const expected of pages.toReversed().slice(1))
    expect(await swipe(300, 100)).toEqual(expected);

  // Swipes across the reading direction and short ones do nothing.
  const count = (await events(page)).length;
  await touchTap(page, 200, 450, 215);
  await page.waitForTimeout(200);
  expect((await events(page)).length).toBe(count);
});

test('turns pages with a fixed design by swiping, and never scrolls them', async ({ page }) => {
  const options = { fixedPages: true, chapters: 5, paragraphsPerChapter: 2 };
  for (const [direction, forward, back] of [
    ['ltr', [300, 100], [100, 300]],
    ['rtl', [100, 300], [300, 100]],
  ] as const) {
    const { bytes } = createSyntheticEpub({ ...options, direction });
    await openBook(page, bytes, undefined, {
      animatePageTurns: true,
      preferences: { flow: 'scrolled', verticalFlow: 'scrolled' },
    });
    expect(await layout(page)).toMatchObject({ fixedPages: true, flow: 'paginated', direction });
    expect(await chapter(page)).toBe(0);
    await touchTap(page, forward[0], 450, forward[1]);
    await expect.poll(() => chapter(page)).toBeGreaterThan(0);
    await touchTap(page, back[0], 450, back[1]);
    await expect.poll(() => chapter(page)).toBe(0);
  }
});

test('forces every direction and comes back to the same page', async ({ page }) => {
  for (const options of [{}, VERTICAL_BOOK]) {
    await openBook(page, createSyntheticEpub(options).bytes);
    await page.evaluate(async () => {
      await window.reader.goTo(2);
      await window.reader.next();
    });
    const position = await settledPosition(page);
    const visible = await visibleParagraphs(page);
    const own = await chapterStyle(page);

    const modes = [
      ['ltr', { writingMode: 'horizontal-tb', direction: 'ltr' }],
      ['rtl', { writingMode: 'horizontal-tb', direction: 'rtl' }],
      ['vertical-rl', { writingMode: 'vertical-rl', direction: 'ltr' }],
    ] as const;
    const count = (await events(page)).length;
    for (const [writingMode, expected] of modes) {
      await switchTo(page, { writingMode });
      expect(await chapterStyle(page)).toEqual(expected);
      expect(await settledPosition(page)).toMatchObject({ chapterIndex: 2 });
    }
    await switchTo(page, { writingMode: 'auto' });
    expect(await chapterStyle(page)).toEqual(own);
    expect(await settledPosition(page)).toMatchObject({ cfi: position.cfi });
    expect(await visibleParagraphs(page)).toEqual(visible);
    const reasons = (await events(page)).slice(count).map(({ reason }) => reason);
    expect(reasons).not.toContain('navigation');

    // Forward and back work in every direction.
    for (const [writingMode] of modes) {
      await switchTo(page, { writingMode });
      const before = await settledPosition(page);
      await page.evaluate(() => window.reader.next());
      expect((await settledPosition(page)).fraction).toBeGreaterThan(before.fraction);
      await page.evaluate(() => window.reader.prev());
      expect((await settledPosition(page)).fraction).toBeCloseTo(before.fraction);
    }
  }
});

test('scrolls vertical books in horizontal lines and restores them afterwards', async ({
  page,
}) => {
  await openBook(page, createSyntheticEpub(VERTICAL_BOOK).bytes);
  await page.evaluate(() => window.reader.goTo(1));
  const position = await settledPosition(page);
  await switchTo(page, { verticalFlow: 'scrolled' });
  expect(await layout(page)).toMatchObject({
    detected: 'vertical-rl',
    shown: 'ltr',
    direction: 'ltr',
  });
  await expect.poll(() => chapterFrames(page).length).toBeGreaterThan(1);
  expect(await chapterStyle(page)).toEqual({ writingMode: 'horizontal-tb', direction: 'ltr' });
  expect((await visibleParagraphs(page))[0]).toBe('[2.1]');

  await switchTo(page, { verticalFlow: 'paginated' });
  expect((await chapterStyle(page))?.writingMode).toBe('vertical-rl');
  expect(await settledPosition(page)).toEqual({ ...position, reason: 'layout' });
});

test('places furigana above horizontal and beside vertical lines', async ({ page }) => {
  for (const options of [JAPANESE_BOOK, VERTICAL_BOOK]) {
    await openBook(page, createSyntheticEpub(options).bytes);
    const { base, reading } = await chapterFrame(page).evaluate(() => {
      const ruby = document.querySelector('ruby');
      const range = document.createRange();
      if (ruby?.firstChild) range.selectNode(ruby.firstChild);
      const box = ({ left, right, top, bottom }: DOMRect) => ({ left, right, top, bottom });
      return {
        base: box(range.getBoundingClientRect()),
        reading: box(ruby?.querySelector('rt')?.getBoundingClientRect() ?? new DOMRect()),
      };
    });
    const middle = { x: (reading.left + reading.right) / 2, y: (reading.top + reading.bottom) / 2 };
    if (options === JAPANESE_BOOK) expect(middle.y).toBeLessThan(base.top + 2);
    else expect(middle.x).toBeGreaterThan(base.right - 2);
  }
});
