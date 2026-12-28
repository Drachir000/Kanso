import type { Page } from '@playwright/test';
import { KANJI_BOOK, VERTICAL_KANJI_BOOK } from '../fixtures/synthetic-epub';
import {
  allBooks,
  chapterFrames,
  chapterStyle,
  drawnHighlights,
  epubFile,
  importBooks,
  linesOf,
  tapPage,
  waitForPage,
} from './book-helpers';
import { hideControls, PHONE, showControls } from './comic-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/*
 * How kanji are read, but only for those who ask. Also runs on the production bundle, since the
 * dictionary is loaded differently there.
 */
test.use({ trace: BOOK_TRACE, viewport: PHONE, hasTouch: true });

const button = (page: Page, name: string) => page.getByRole('button', { name });
const hint = (page: Page) => page.getByRole('dialog', { name: 'Reading' });
const selectionMenu = (page: Page) => page.getByRole('toolbar', { name: 'Selected text' });
const toggle = (page: Page) => button(page, 'Kanji Hint Tap').and(page.locator('[aria-pressed]'));
const chip = (page: Page) => button(page, 'Turn off Kanji Hint Tap');
const controls = (page: Page) => button(page, 'Back to library');
const percent = (page: Page) => page.getByRole('contentinfo').textContent();

/** The analyzer, which is only there once somebody has asked for a reading. */
const analyzers = (page: Page) =>
  page.workers().filter((worker) => worker.url().includes('kuromoji'));

/** Returns how far into the book its first page is. */
async function openBook(page: Page, options: Parameters<typeof epubFile>[1] = {}) {
  await page.goto('/');
  await importBooks(page, epubFile('kanji.epub', options));
  await openAgain(page, options.title);
  return percent(page);
}

async function openAgain(page: Page, title = 'The Quiet Harbour'): Promise<void> {
  await allBooks(page).getByRole('button', { name: title }).first().click();
  await expect(page.getByRole('contentinfo')).toHaveText(/%/);
  // The first page is in its final place once the fonts are there.
  await page.waitForTimeout(300);
}

async function scrollContinuously(page: Page): Promise<void> {
  await showControls(page);
  await button(page, 'Reading settings').click();
  await page.getByRole('tab', { name: 'Reading Mode' }).click();
  await page.getByRole('dialog').getByText('Continuous Scroll', { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await hideControls(page);
  await page.waitForTimeout(300);
}

/** Selects text like a reader would. `inside` tells it apart from the same text elsewhere. */
async function select(page: Page, text: string, inside = text): Promise<void> {
  for (const chapter of chapterFrames(page)) {
    await chapter.evaluate(
      ([wanted, around]) => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text) {
          const found = node.data.indexOf(around);
          if (found < 0) continue;
          const start = found + around.indexOf(wanted);
          getSelection()?.setBaseAndExtent(node, start, node, start + wanted.length);
          return;
        }
      },
      [text, inside] as const,
    );
  }
  await expect(selectionMenu(page)).toBeVisible();
}

const askForHint = (page: Page) =>
  selectionMenu(page).getByRole('button', { name: 'Hint' }).click();

async function turnOn(page: Page): Promise<void> {
  await showControls(page);
  await toggle(page).click();
  await expect(controls(page)).toBeHidden();
  await expect(chip(page)).toBeVisible();
}

/** Where the text begins. `inside` tells it apart from the same characters in other places. */
async function boxOf(page: Page, text: string, inside = text) {
  const [line] = await linesOf(page, inside);
  if (!line) throw new Error(`"${inside}" has no place on the page`);
  const { writingMode } = (await chapterStyle(page)) ?? {};
  const isVertical = writingMode === 'vertical-rl';
  const start = inside.indexOf(text) / inside.length;
  const share = text.length / inside.length;
  return {
    isVertical,
    x: isVertical ? line.x : line.x + line.width * start,
    y: isVertical ? line.y + line.height * start : line.y,
    width: isVertical ? line.width : line.width * share,
    height: isVertical ? line.height * share : line.height,
  };
}

async function tapText(page: Page, text: string, inside = text): Promise<void> {
  const { x, y, width, height } = await boxOf(page, text, inside);
  await page.mouse.click(x + width / 2, y + height / 2);
}

/** The hint has to be next to the word, without covering it or leaving the screen. */
async function expectNextTo(page: Page, word: string, inside = word): Promise<void> {
  const anchor = await boxOf(page, word, inside);
  const box = await hint(page).boundingBox();
  if (!box) throw new Error('There is no hint');
  const middle = { x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height / 2 };
  if (anchor.isVertical) {
    const isRight = box.x >= anchor.x + anchor.width;
    const distance = isRight ? box.x - (anchor.x + anchor.width) : anchor.x - (box.x + box.width);
    expect(distance).toBeGreaterThanOrEqual(0);
    expect(distance).toBeLessThan(12);
    expect(box.y).toBeLessThan(middle.y);
    expect(box.y + box.height).toBeGreaterThan(middle.y);
  } else {
    const distance = anchor.y - (box.y + box.height);
    expect(distance).toBeGreaterThanOrEqual(0);
    expect(distance).toBeLessThan(12);
    expect(box.x).toBeLessThan(middle.x);
    expect(box.x + box.width).toBeGreaterThan(middle.x);
  }
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
  expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height);
}

/** Everything that hints must never touch. */
const markup = (page: Page) =>
  Promise.all(
    chapterFrames(page).map((frame) => frame.evaluate(() => document.documentElement.outerHTML)),
  );

const sandboxes = (page: Page) =>
  Promise.all(
    chapterFrames(page).map((frame) =>
      frame.evaluate(() => window.frameElement?.getAttribute('sandbox')),
    ),
  );

for (const [name, book] of [
  ['horizontal', KANJI_BOOK],
  ['vertical', VERTICAL_KANJI_BOOK],
] as const) {
  test(`shows no readings in ${name} books that nobody asked for`, async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    const start = await openBook(page, book);
    const before = await markup(page);

    // A tap on a kanji is a tap like any other.
    await expect(hint(page)).toHaveCount(0);
    await expect(chip(page)).toHaveCount(0);
    await tapPage(page, 0.5);
    await expect(controls(page)).toBeVisible();
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
    await hideControls(page);
    await tapPage(page, name === 'vertical' ? 0.1 : 0.9);
    await expect.poll(() => percent(page)).not.toBe(start);
    await expect(hint(page)).toHaveCount(0);

    // All of these belong to the publisher.
    const inFile = book.chapterTexts[0].join('').match(/<ruby>/g);
    expect(before.join('').match(/<ruby>/g)).toEqual(inFile);
    expect(await markup(page)).toEqual(before);
    expect(analyzers(page)).toEqual([]);
    // Neither the worker nor any file of the dictionary.
    expect(requests.filter((url) => /kuromoji\.worker|\.dat/.test(url))).toEqual([]);
    for (const sandbox of await sandboxes(page)) expect(sandbox).not.toContain('allow-scripts');
  });

  test(`explains selected words in ${name} books`, async ({ page }) => {
    const start = await openBook(page, book);
    const before = await markup(page);

    // The same kanji, but another word.
    for (const [sentence, word, reading] of [
      ['学校へ行く', '行く', 'いく'],
      ['式を行う', '行う', 'おこなう'],
    ] as const) {
      await select(page, '行', sentence);
      await askForHint(page);
      await expect(hint(page)).toHaveText(reading);
      await expect(selectionMenu(page)).toHaveCount(0);
      await expectNextTo(page, word, sentence);

      // The tap does nothing but close it, although it would turn the page.
      await tapPage(page, name === 'vertical' ? 0.05 : 0.95, 0.9);
      await expect(hint(page)).toHaveCount(0);
    }
    await expect(controls(page)).toBeHidden();
    expect(await percent(page)).toBe(start);
    expect(await markup(page)).toEqual(before);

    // It belongs to this page.
    await select(page, '食べられなかった');
    await askForHint(page);
    await expect(hint(page)).toHaveText('たべられなかった');
    await expectNextTo(page, '食べられなかった');
    await page.keyboard.press(name === 'vertical' ? 'ArrowLeft' : 'ArrowRight');
    await expect(hint(page)).toHaveCount(0);
    await expect.poll(() => percent(page)).not.toBe(start);
  });
}

for (const [name, book] of [
  ['horizontal pages', KANJI_BOOK],
  ['vertical pages', VERTICAL_KANJI_BOOK],
  ['continuous scrolling', KANJI_BOOK],
] as const) {
  test(`explains words with a tap, with ${name}`, async ({ page }) => {
    const start = await openBook(page, book);
    if (name === 'continuous scrolling') await scrollContinuously(page);
    const before = await markup(page);
    await turnOn(page);

    await tapText(page, '行', '学校へ行く');
    await expect(hint(page)).toHaveText('いく');
    await expectNextTo(page, '行く', '学校へ行く');

    // Another word at once, this time by its ending.
    await tapText(page, 'う', '式を行う');
    await expect(hint(page)).toHaveText('おこなう');
    await expectNextTo(page, '行う', '式を行う');
    await expect(hint(page)).toHaveCount(1);

    // Every tap somewhere else only closes it.
    await tapPage(page, 0.5, 0.97);
    await expect(hint(page)).toHaveCount(0);
    await tapText(page, '勉強', '日本語を勉強する');
    await expect(hint(page)).toHaveText('べんきょう');
    await page.keyboard.press('Escape');
    await expect(hint(page)).toHaveCount(0);
    await tapText(page, '日本語', '日本語を勉強する');
    await expect(hint(page)).toHaveText('にほんご');

    // The publisher has already said how to read this one.
    await tapText(page, '転生');
    await expect(hint(page)).toHaveCount(0);
    await tapText(page, '転生');
    await page.waitForTimeout(300);
    await expect(hint(page)).toHaveCount(0);
    await expect(controls(page)).toBeHidden();
    await tapText(page, '旅立', 'して旅立つ');
    await expect(hint(page)).toHaveText('たびだつ');
    expect(await markup(page)).toEqual(before);
    for (const sandbox of await sandboxes(page)) expect(sandbox).not.toContain('allow-scripts');

    if (name === 'continuous scrolling') await page.mouse.wheel(0, 400);
    else await page.keyboard.press(name === 'vertical pages' ? 'ArrowLeft' : 'ArrowRight');
    await expect(hint(page)).toHaveCount(0);
    await expect.poll(() => percent(page)).not.toBe(start);
    await expect(chip(page)).toBeVisible();

    // From now on, taps on kanji turn pages again.
    await chip(page).click();
    await expect(chip(page)).toHaveCount(0);
    await tapPage(page, 0.5);
    await expect(controls(page)).toBeVisible();
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(hint(page)).toHaveCount(0);
  });
}

test('taps that are not about kanji work as always', async ({ page }) => {
  const start = await openBook(page, KANJI_BOOK);
  // Covers a word with kanji and its endings, which are words of their own for the dictionary.
  await select(page, '食べられなかった');
  await selectionMenu(page).getByRole('button', { name: 'Amber' }).click();
  await expect.poll(async () => (await drawnHighlights(page)).length).toBe(1);
  await turnOn(page);

  await tapText(page, '食', '食べられなかった');
  await expect(hint(page)).toHaveText('たべ');
  await tapPage(page, 0.5, 0.97);
  await expect(hint(page)).toHaveCount(0);
  const editor = page.getByRole('dialog', { name: 'Highlight' });
  await tapText(page, 'か', '食べられなかった');
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);

  // Kana in the middle of the page, and the margin next to the text.
  await tapText(page, 'な', 'とてもしずかな');
  await expect(controls(page)).toBeVisible();
  await tapPage(page, 0.5, 0.5);
  await expect(controls(page)).toBeHidden();
  await tapPage(page, 0.98, 0.3);
  await expect.poll(() => percent(page)).not.toBe(start);
  await expect(hint(page)).toHaveCount(0);
});

test('explains words on pages with a fixed size', async ({ page }) => {
  await openBook(page, { ...KANJI_BOOK, fixedPages: true });
  await turnOn(page);
  // These pages are scaled as a whole, so positions inside of them are not those on the screen.
  const places = await Promise.all(
    chapterFrames(page).map((frame) =>
      frame.evaluate(() => {
        const area = window.frameElement?.getBoundingClientRect();
        const text = document.querySelector('p')?.firstChild;
        if (!area || !text?.textContent?.startsWith('学校へ行く')) return null;
        const range = document.createRange();
        range.setStart(text, 3);
        range.setEnd(text, 5);
        const word = range.getBoundingClientRect();
        const zoom = area.width / window.innerWidth;
        return {
          zoom,
          x: area.left + (word.left + word.width / 2) * zoom,
          top: area.top + word.top * zoom,
          height: word.height * zoom,
        };
      }),
    ),
  );
  const word = places.find((place) => place !== null);
  if (!word) throw new Error('The word is not on the page');
  expect(word.zoom).toBeLessThan(0.9);

  await page.mouse.click(word.x - 2, word.top + word.height / 2);
  await expect(hint(page)).toHaveText('いく');
  const box = await hint(page).boundingBox();
  const distance = word.top - ((box?.y ?? 0) + (box?.height ?? 0));
  expect(distance).toBeGreaterThanOrEqual(0);
  expect(distance).toBeLessThan(12);
  expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) / 2 - word.x)).toBeLessThan(3);
});

test('the dictionary is loaded once, and only as long as the book is open', async ({ page }) => {
  await openBook(page, KANJI_BOOK);
  expect(analyzers(page)).toEqual([]);
  await turnOn(page);
  await expect.poll(() => analyzers(page).length).toBe(1);
  for (const [word, reading] of [
    ['日本語', 'にほんご'],
    ['勉強', 'べんきょう'],
  ] as const) {
    await tapText(page, word, '日本語を勉強する');
    await expect(hint(page)).toHaveText(reading);
  }
  expect(analyzers(page)).toHaveLength(1);

  await page.goBack();
  await expect(hint(page)).toHaveCount(0);
  await expect(chip(page)).toBeVisible();
  await page.goBack();
  await expect(allBooks(page)).toBeVisible();
  await expect.poll(() => analyzers(page)).toEqual([]);

  // The next time, the reader has to want it again.
  await openAgain(page, KANJI_BOOK.title);
  await expect(chip(page)).toHaveCount(0);
  await showControls(page);
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
  expect(analyzers(page)).toEqual([]);
});

test('is not offered where it makes no sense', async ({ page }) => {
  await openBook(page);
  await waitForPage(page);
  await select(page, 'Rain');
  await expect(selectionMenu(page).getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(selectionMenu(page).getByRole('button', { name: 'Hint' })).toHaveCount(0);
  await tapPage(page, 0.5, 0.97);
  await expect(selectionMenu(page)).toHaveCount(0);
  await showControls(page);
  await expect(toggle(page)).toHaveCount(0);
  expect(analyzers(page)).toEqual([]);

  // In Chinese, the same characters are read in another way.
  await openBook(page, { ...KANJI_BOOK, language: 'zh-TW', title: '另一本書' });
  await select(page, '学校');
  await expect(selectionMenu(page).getByRole('button', { name: 'Hint' })).toHaveCount(0);
  await tapPage(page, 0.5, 0.97);
  await showControls(page);
  await expect(toggle(page)).toHaveCount(0);
});
