import type { Page } from '@playwright/test';
import type { BookStyles } from '../../src/engines/epub/style-injector';
import { createSyntheticEpub, VERTICAL_BOOK } from '../fixtures/synthetic-epub';
import { createSyntheticTtf, FONT_ADVANCE_EM } from '../fixtures/synthetic-font';
import { chapterFrame, visibleParagraphs } from './book-helpers';
import { events, openBook, settledPosition, switchTo } from './engine-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

test.use({ trace: BOOK_TRACE, viewport: { width: 412, height: 800 } });

const size = (px: number) => `html { font-size: ${px}px !important }`;
const margins = (top: number, bottom: number, side: number) => ({ top, bottom, side });

/** Applies styles one after the other, without waiting, and resolves once the page has settled. */
async function restyle(page: Page, ...changes: Partial<BookStyles>[]): Promise<void> {
  await page.evaluate((all) => {
    for (const change of all) window.reader.setStyles(change);
  }, changes);
  await page.waitForTimeout(250);
}

const turnPages = (page: Page, count: number) =>
  page.evaluate(async (steps) => {
    for (let i = 0; i < Math.abs(steps); i += 1) {
      await (steps > 0 ? window.reader.next() : window.reader.prev());
    }
  }, count);

/** Everything that was reported since the last call. */
const newEvents = async (page: Page) => {
  const found = await events(page);
  await page.evaluate(() => window.events.splice(0));
  return found;
};

for (const [name, book, preferences] of [
  ['pages', {}, {}],
  ['vertical pages', VERTICAL_BOOK, {}],
  ['continuous scrolling', {}, { flow: 'scrolled' }],
] as const) {
  test(`keeps the place in ${name} whatever happens to the text`, async ({ page }) => {
    const { bytes } = createSyntheticEpub({ ...book, paragraphsPerChapter: 30 });
    await openBook(page, bytes, undefined, { preferences });
    await restyle(page, { layout: size(16), margins: margins(16, 0, 28) });
    await page.evaluate(() => window.reader.goTo(1));
    await turnPages(page, 2);
    const before = await settledPosition(page);
    const [first = ''] = await visibleParagraphs(page);
    expect(first).toMatch(/^\[2\./);
    await newEvents(page);

    for (const change of [
      { layout: size(28) },
      { margins: margins(48, 48, 48) },
      { layout: size(10) },
      { margins: margins(0, 0, 0) },
    ]) {
      await restyle(page, change);
      expect((await settledPosition(page)).chapterIndex).toBe(1);
    }
    // Like a slider that is dragged to its end and back.
    const steps = Array.from({ length: 24 }, (_, step) => ({ layout: size(16 + (step % 13)) }));
    await restyle(page, ...steps, { layout: size(16), margins: margins(16, 0, 28) });

    expect((await visibleParagraphs(page))[0]).toBe(first);
    const reported = await newEvents(page);
    expect(new Set(reported.map(({ reason }) => reason))).toEqual(new Set(['layout']));
    expect(reported.at(-1)?.cfi).toBe(before.cfi);
    expect(reported.every(({ percent }) => percent > 0)).toBe(true);
  });
}

test('shows the same text again on the last page of a chapter after paging back', async ({
  page,
}) => {
  await openBook(page, createSyntheticEpub({ paragraphsPerChapter: 30 }).bytes);
  await restyle(page, { layout: size(16) });
  await page.evaluate(() => window.reader.goTo(2));
  await turnPages(page, -1);
  const before = await settledPosition(page);
  expect(before.chapterIndex).toBe(1);
  const [first] = await visibleParagraphs(page);

  // foliate-js only remembers "the last page", which contains much less text now. The text that was
  // on the screen needs several pages, and the reader has to be on the first of them.
  await restyle(page, { layout: size(30) });
  const pagesToEnd = await page.evaluate(() => {
    const { page: current, pages } = (
      document.querySelector('foliate-view') as unknown as {
        renderer: { page: number; pages: number };
      }
    ).renderer;
    // foliate-js adds an empty page at both ends.
    return pages - 2 - current;
  });
  expect(pagesToEnd).toBeGreaterThan(0);
  await restyle(page, { layout: size(16) });
  expect((await visibleParagraphs(page))[0]).toBe(first);
  expect((await settledPosition(page)).cfi).toBe(before.cfi);
});

test('turns pages as usual while the text changes', async ({ page }) => {
  await openBook(page, createSyntheticEpub({ paragraphsPerChapter: 30 }).bytes);
  await page.evaluate(async () => {
    const turns: Promise<void>[] = [];
    for (let step = 0; step < 6; step += 1) {
      window.reader.setStyles({ layout: `html { font-size: ${14 + step}px !important }` });
      if (step % 3 === 0) turns.push(window.reader.next());
    }
    await Promise.all(turns);
  });
  const { cfi, reason } = await settledPosition(page);
  expect((await visibleParagraphs(page)).length).toBeGreaterThan(0);
  expect(['navigation', 'layout']).toContain(reason);
  const isProgress = (await events(page)).filter((event) => event.reason === 'navigation');
  expect(isProgress).toHaveLength(2);
  expect(cfi).not.toBe((await events(page))[0]?.cfi);
});

test('puts margins around the text of every page, without cutting off or adding any', async ({
  page,
}) => {
  /** Edges of all visible text, and of the window. */
  const edges = () =>
    chapterFrame(page).evaluate(() => {
      const element = window.frameElement;
      if (!element) throw new Error('Not in a chapter');
      const frame = element.getBoundingClientRect();
      const { innerWidth, innerHeight } = window.parent;
      // Hides the neighbouring pages.
      const page = (element.getRootNode() as ShadowRoot).host.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(document.body);
      const lines = [...range.getClientRects()]
        .map((line) => new DOMRect(line.x + frame.x, line.y + frame.y, line.width, line.height))
        .filter((line) => line.width * line.height > 0)
        .filter((line) => line.right > page.left + 1 && line.left < page.right - 1)
        .filter((line) => line.bottom > page.top + 1 && line.top < page.bottom - 1);
      return {
        left: Math.min(...lines.map((line) => line.left)),
        right: innerWidth - Math.max(...lines.map((line) => line.right)),
        top: Math.min(...lines.map((line) => line.top)),
        bottom: innerHeight - Math.max(...lines.map((line) => line.bottom)),
      };
    });

  for (const book of [{}, VERTICAL_BOOK]) {
    await openBook(page, createSyntheticEpub({ ...book, paragraphsPerChapter: 20 }).bytes);
    const layout = `${size(16)} body { text-align: justify }`;
    for (const [top, bottom, side] of [
      [0, 0, 0],
      [40, 24, 36],
      [96, 96, 96],
    ] as const) {
      await restyle(page, { layout, margins: margins(top, bottom, side) });
      await page.evaluate(() => window.reader.goTo(0));
      await turnPages(page, 1);
      await page.waitForTimeout(150);
      const found = await edges();
      for (const [edge, margin] of [
        [found.left, side],
        [found.right, side],
        [found.top, top],
        [found.bottom, bottom],
      ] as const) {
        expect(edge).toBeGreaterThanOrEqual(margin - 1);
      }
      // The lines use the whole width, or height if they are vertical.
      const start = book === VERTICAL_BOOK ? found.top - top : found.left - side;
      expect(start).toBeLessThan(12);
    }

    // Through the whole chapter: every page has text.
    await restyle(page, { margins: margins(0, 0, 0) });
    await page.evaluate(() => window.reader.goTo(0));
    let pages = 0;
    for (; (await settledPosition(page)).chapterIndex === 0 && pages < 60; pages += 1) {
      const { left, right } = await edges();
      expect(left).toBeLessThan(412);
      expect(right).toBeLessThan(412);
      await turnPages(page, 1);
    }
    expect(pages).toBeGreaterThan(1);
    expect(pages).toBeLessThan(60);
  }
});

test('gives fonts to every chapter without loading them again for each change', async ({
  page,
}) => {
  const { bytes } = createSyntheticEpub({ paragraphsPerChapter: 20 });
  await openBook(page, bytes);
  const fontFaces = await page.evaluate((encoded) => {
    const data = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([data], { type: 'font/ttf' }));
    return `@font-face { font-family: 'Boxes'; src: url("${url}") format("truetype"); }`;
  }, Buffer.from(createSyntheticTtf()).toString('base64'));

  const measure = () =>
    chapterFrame(page).evaluate(() => {
      const range = document.createRange();
      const text = document.querySelector('p')?.firstChild;
      if (text) {
        range.setStart(text, 0);
        range.setEnd(text, 1);
      }
      const faces = [...document.fonts].map(({ family, status }) => `${family} ${status}`);
      return { width: range.getBoundingClientRect().width, faces };
    });
  const useFont = `${size(16)} body * { font-family: Boxes !important }`;
  await turnPages(page, 1);
  await restyle(page, { fontFaces, layout: useFont });
  await expect.poll(measure).toEqual({ width: FONT_ADVANCE_EM * 16, faces: ['Boxes loaded'] });

  // The same font objects survive a change of everything else.
  const keep = () =>
    chapterFrame(page).evaluate(() => Object.assign(window, { kept: [...document.fonts][0] }));
  await keep();
  await restyle(page, { layout: useFont.replace('16px', '20px'), paint: 'html { color: teal }' });
  expect((await measure()).width).toBe(FONT_ADVANCE_EM * 20);
  const isSame = () =>
    chapterFrame(page).evaluate(
      () => (window as unknown as { kept?: FontFace }).kept === [...document.fonts][0],
    );
  expect(await isSame()).toBe(true);

  // Later chapters have it, too, and so do the pages of another reading mode.
  await page.evaluate(() => window.reader.goTo(2));
  await expect.poll(measure).toEqual({ width: FONT_ADVANCE_EM * 20, faces: ['Boxes loaded'] });
  await switchTo(page, { flow: 'scrolled' });
  await expect.poll(measure).toEqual({ width: FONT_ADVANCE_EM * 20, faces: ['Boxes loaded'] });

  await restyle(page, { fontFaces: '' });
  expect((await measure()).faces).toEqual([]);
});

test('makes absolute sizes, weights and alignment of a book adjustable', async ({ page }) => {
  const { bytes } = createSyntheticEpub({
    styles: {
      'main.css':
        'p { font-size: 12pt; line-height: 24px; font-weight: normal; text-align: left }' +
        'p:nth-of-type(2) { font-weight: bold; text-align: center }',
    },
    chapterHead: '<style>p:nth-of-type(3) { font-size: 8px }</style>',
  });
  await openBook(page, bytes);
  const read = (index: number) =>
    chapterFrame(page).evaluate((at) => {
      const element = document.querySelectorAll('p')[at] ?? document.body;
      const { fontSize, lineHeight, fontWeight, textAlign } = getComputedStyle(element);
      return [fontSize, lineHeight, fontWeight, textAlign];
    }, index);
  // Without any changes, the book looks exactly as intended.
  expect(await read(0)).toEqual(['16px', '24px', '400', 'left']);
  expect(await read(1)).toEqual(['16px', '24px', '700', 'center']);
  expect(await read(2)).toEqual(['8px', '24px', '400', 'left']);

  const layout = `${size(32)} html { --kanso-font-weight: 300; --kanso-text-align: justify }`;
  await restyle(page, { layout });
  expect(await read(0)).toEqual(['32px', '48px', '300', 'justify']);
  expect(await read(1)).toEqual(['32px', '48px', '700', 'center']);
  expect(await read(2)).toEqual(['16px', '48px', '300', 'justify']);
});

test('accepts new colours at any moment while a book is opened', async ({ page }) => {
  // foliate-js loads this part only once the view already exists.
  await page.route(/paginator/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fallback();
  });
  await page.goto('/manifest.webmanifest');
  const book = { isOpen: false };
  const opening = openBook(page, createSyntheticEpub().bytes).then(() => {
    book.isOpen = true;
  });
  let count = 0;
  while (!book.isOpen) {
    count += 1;
    await page.evaluate((value) => {
      const reader = window.reader as typeof window.reader | undefined;
      reader?.setStyles({ paint: `html { --count: ${value} }` });
    }, count);
    await page.waitForTimeout(10);
  }
  await opening;
  expect(count).toBeGreaterThan(10);
  const applied = () =>
    chapterFrame(page).evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--count'),
    );
  expect(await applied()).toBe(String(count));
});
