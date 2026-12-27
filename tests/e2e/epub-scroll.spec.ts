import type { Page } from '@playwright/test';
import { createSyntheticEpub } from '../fixtures/synthetic-epub';
import { chapterFrames, paragraphs, visibleParagraphs } from './book-helpers';
import {
  events,
  holdChaptersWhileLoading,
  openBook,
  settledPosition,
  switchTo,
  touchTap,
  trackObjectUrls,
} from './engine-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/* Continuous scrolling, without the app around it. */
const SCROLLED = { preferences: { flow: 'scrolled' } } as const;
const HEIGHT = 915;

test.use({ viewport: { width: 412, height: HEIGHT }, trace: BOOK_TRACE });

const markersToY = async (page: Page) =>
  new Map((await paragraphs(page)).map(({ marker, y }) => [marker, y]));

/**
 * Scrolls with the mouse wheel and checks that the text moves by exactly that much, whatever
 * happens to the chapters around it.
 */
async function scrollBy(page: Page, distance: number): Promise<void> {
  const before = await markersToY(page);
  await page.mouse.wheel(0, distance);
  await expect
    .poll(async () => {
      const after = await markersToY(page);
      const moved = [...before].flatMap(([marker, y]) => {
        const now = after.get(marker);
        return now === undefined ? [] : Math.round(y - now);
      });
      return [...new Set(moved)];
    })
    .toEqual([distance]);
}

test('scrolls through chapters and back without a stop or a jump', async ({ page }) => {
  // Short enough to cross several borders, and too long to have all of the book on the page.
  await openBook(
    page,
    createSyntheticEpub({ chapters: 8, paragraphsPerChapter: 25 }).bytes,
    undefined,
    SCROLLED,
  );
  expect((await visibleParagraphs(page))[0]).toBe('[1.1]');
  await page.mouse.move(200, 450);

  const visibleChapter = async () => (await visibleParagraphs(page))[0]?.slice(0, 2);
  const scrollUntil = async (chapter: string, distance: number) => {
    for (let i = 0; i < 40 && (await visibleChapter()) !== chapter; i += 1) {
      const reports = (await events(page)).length;
      await scrollBy(page, distance);
      await expect.poll(async () => (await events(page)).length).toBeGreaterThan(reports);
    }
    expect(await visibleChapter()).toBe(chapter);
  };

  await scrollUntil('[4', 600);
  const fractions = (await events(page)).map(({ fraction }) => fraction);
  expect(fractions).toEqual(fractions.toSorted((a, b) => a - b));
  await scrollUntil('[1', -600);

  // The position follows the text in both directions and passes every chapter.
  const chapters = (await events(page)).map(({ chapterIndex }) => chapterIndex);
  const visited = chapters.filter((chapter, index) => chapter !== chapters[index - 1]);
  expect(visited).toEqual([0, 1, 2, 3, 2, 1, 0]);
});

test('restores a scrolled position exactly', async ({ page }) => {
  const { bytes } = createSyntheticEpub();
  await openBook(page, bytes, undefined, SCROLLED);
  await page.evaluate(() => window.reader.goTo(2));
  await page.mouse.move(200, 450);
  for (const distance of [500, 333, 777]) {
    await scrollBy(page, distance);
    await page.waitForTimeout(300);
    const saved = await settledPosition(page);
    expect(saved).toMatchObject({ reason: 'navigation', chapterIndex: 2 });
    const top = (await visibleParagraphs(page))[0];

    await openBook(page, bytes, saved.cfi, SCROLLED);
    expect(await settledPosition(page)).toEqual({ ...saved, reason: 'open' });
    expect((await visibleParagraphs(page))[0]).toBe(top);
    expect(new Set((await events(page)).map(({ reason }) => reason))).toEqual(new Set(['open']));
  }
});

test('jumps to any place and reaches both ends of the book', async ({ page }) => {
  await openBook(page, createSyntheticEpub().bytes, undefined, SCROLLED);
  expect(await settledPosition(page)).toMatchObject({ chapterIndex: 0, chapterFraction: 0 });

  await page.evaluate(() => window.reader.goTo('OEBPS/text/chapter-4.xhtml'));
  expect(await settledPosition(page)).toMatchObject({
    chapterTitle: 'Chapter 4',
    chapterFraction: 0,
  });
  await page.evaluate(() => window.reader.goTo('OEBPS/text/chapter-1.xhtml#p20'));
  expect((await visibleParagraphs(page))[0]).toBe('[1.20]');
  expect(await settledPosition(page)).toMatchObject({ chapterTitle: 'The Letter' });

  await page.evaluate(() => window.reader.goToFraction(1));
  const end = await settledPosition(page);
  expect(end).toMatchObject({ chapterIndex: 4, percent: 100 });
  expect((await visibleParagraphs(page)).at(-1)).toBe('[5.30]');
  await page.evaluate(() => window.reader.next());
  expect(await settledPosition(page)).toEqual(end);

  await page.evaluate(() => window.reader.goToFraction(0));
  await page.evaluate(() => window.reader.prev());
  expect(await settledPosition(page)).toMatchObject({ chapterIndex: 0, chapterFraction: 0 });
});

test('follows the finger, which is not a tap', async ({ page }) => {
  await openBook(page, createSyntheticEpub().bytes, undefined, SCROLLED);
  await page.evaluate(() => {
    window.taps = 0;
    window.reader.onTap(() => (window.taps += 1));
  });
  const before = (await markersToY(page)).get('[1.5]') ?? NaN;
  const client = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: y === undefined ? [] : [{ x: 200, y }],
    });
  await touch('touchStart', 700);
  for (let y = 680; y >= 300; y -= 20) {
    await touch('touchMove', y);
    await page.waitForTimeout(16);
  }
  // Holding still first means that the text does not keep moving on its own.
  await page.waitForTimeout(200);
  await touch('touchEnd');
  const position = await settledPosition(page);
  const moved = before - ((await markersToY(page)).get('[1.5]') ?? NaN);
  // The first few pixels only decide whether it is a tap.
  expect(moved).toBeGreaterThan(350);
  expect(moved).toBeLessThanOrEqual(400);
  expect(position).toMatchObject({ reason: 'navigation', chapterIndex: 0 });
  expect(await page.evaluate(() => window.taps)).toBe(0);

  await touchTap(page, 200, 450);
  await expect.poll(() => page.evaluate(() => window.taps)).toBe(1);
});

test('stays in place while earlier chapters arrive, even at the very end', async ({ page }) => {
  await page.addInitScript(() => {
    // The app has no access to the inside of the element, but this test needs it.
    const prototype = Element.prototype as {
      attachShadow: (this: Element, init: ShadowRootInit) => ShadowRoot;
    };
    const { attachShadow } = prototype;
    prototype.attachShadow = function (init) {
      return attachShadow.call(this, { ...init, mode: 'open' });
    };
  });
  // Every chapter is shorter than the screen, so the last one cannot reach the top.
  const { bytes } = createSyntheticEpub({ chapters: 20, paragraphsPerChapter: 3 });
  await openBook(page, bytes, undefined, SCROLLED);
  const { moved, added } = await page.evaluate(async () => {
    await window.reader.goTo(19);
    const scroller = document
      .querySelector('foliate-view')
      ?.shadowRoot?.querySelector('kanso-seamless-scroll');
    const last = scroller?.lastElementChild;
    if (!scroller || !last) throw new Error('Nothing is on the page');
    // The reader is faster than the chapters above, which are added right after a jump.
    const count = scroller.childElementCount;
    scroller.scrollTop -= 60;
    const before = last.getBoundingClientRect().top;
    await new Promise((resolve) => setTimeout(resolve, 600));
    return {
      moved: last.getBoundingClientRect().top - before,
      added: scroller.childElementCount - count,
    };
  });
  expect(added).toBeGreaterThan(0);
  expect(Math.abs(moved)).toBeLessThan(1);
});

test('steps by almost a screen, also across chapters', async ({ page }) => {
  for (const animatePageTurns of [false, true]) {
    await openBook(page, createSyntheticEpub().bytes, undefined, { ...SCROLLED, animatePageTurns });
    await page.evaluate(() => window.reader.goTo(1));
    const start = (await markersToY(page)).get('[2.1]') ?? NaN;
    await page.evaluate(() => window.reader.prev());
    const back = (await markersToY(page)).get('[2.1]') ?? NaN;
    expect(Math.abs(back - start - HEIGHT * 0.9)).toBeLessThanOrEqual(1);
    expect(await settledPosition(page)).toMatchObject({ reason: 'navigation', chapterIndex: 0 });
    await page.evaluate(() => window.reader.next());
    expect(Math.abs(((await markersToY(page)).get('[2.1]') ?? NaN) - start)).toBeLessThanOrEqual(1);
    expect(await settledPosition(page)).toMatchObject({ chapterIndex: 1 });
  }
});

test('keeps only the chapters around the reader', async ({ page }) => {
  const liveUrls = await trackObjectUrls(page);
  const { bytes } = createSyntheticEpub({ chapters: 60, paragraphsPerChapter: 8 });
  await openBook(page, bytes, undefined, { ...SCROLLED, animatePageTurns: false });
  let most = 0;
  const chapters = new Set<number>();
  while (!chapters.has(59)) {
    await page.evaluate(() => window.reader.next());
    most = Math.max(most, chapterFrames(page).length);
    chapters.add((await events(page)).at(-1)?.chapterIndex ?? NaN);
    if ((await events(page)).at(-1)?.percent === 100) break;
  }
  expect(most).toBeLessThanOrEqual(12);
  expect(await liveUrls()).toBeLessThanOrEqual(12);
  expect((await visibleParagraphs(page)).at(-1)).toBe('[60.8]');
  await page.evaluate(() => window.reader.destroy());
  expect(await liveUrls()).toBe(0);
});

test('returns to the same page after trying out continuous scrolling', async ({ page }) => {
  await openBook(page, createSyntheticEpub().bytes);
  await page.evaluate(async () => {
    await window.reader.goTo(2);
    await window.reader.next();
  });
  const position = await settledPosition(page);
  const visible = await visibleParagraphs(page);
  const count = (await events(page)).length;

  for (let round = 0; round < 3; round += 1) {
    await switchTo(page, { flow: 'scrolled' });
    expect(await settledPosition(page)).toMatchObject({ reason: 'layout', chapterIndex: 2 });
    expect((await visibleParagraphs(page))[0]).toBe(visible[0]);
    await switchTo(page, { flow: 'paginated' });
    expect(await settledPosition(page)).toEqual({ ...position, reason: 'layout' });
    expect(await visibleParagraphs(page)).toEqual(visible);
  }
  // None of this is progress.
  const reasons = (await events(page)).slice(count).map(({ reason }) => reason);
  expect(new Set(reasons)).toEqual(new Set(['layout']));
});

test('takes over the scrolled position when switching right after scrolling', async ({ page }) => {
  await openBook(page, createSyntheticEpub().bytes, undefined, SCROLLED);
  await page.mouse.move(200, 450);
  await scrollBy(page, 2000);
  await switchTo(page, { flow: 'paginated' });
  await expect.poll(async () => (await visibleParagraphs(page))[0]).not.toBe('[1.1]');
  const { chapterFraction } = await settledPosition(page);
  expect(chapterFraction).toBeGreaterThan(0.2);
  expect((await events(page)).some(({ reason }) => reason === 'navigation')).toBe(true);
});

test('keeps the text in place when the device is rotated or the styles change', async ({
  page,
}) => {
  await openBook(page, createSyntheticEpub().bytes, undefined, SCROLLED);
  await page.evaluate(() => window.reader.goToFraction(0.5));
  const before = await settledPosition(page);
  const [top] = await visibleParagraphs(page);

  for (const viewport of [
    { width: HEIGHT, height: 412 },
    { width: 412, height: HEIGHT },
  ]) {
    await page.setViewportSize(viewport);
    expect(await settledPosition(page)).toEqual(before);
    await expect.poll(async () => (await visibleParagraphs(page))[0]).toBe(top);
  }
  await page.evaluate(() => window.reader.setStyles({ layout: 'p { line-height: 2 }' }));
  await expect.poll(async () => (await visibleParagraphs(page))[0]).toBe(top);
  expect((await events(page)).filter(({ reason }) => reason === 'navigation')).toHaveLength(1);
});

test('survives everything at once while chapters are loading', async ({ page }) => {
  await holdChaptersWhileLoading(page);
  const { bytes } = createSyntheticEpub();
  const isLoading = () => page.evaluate(() => window.isLoadingChapter());
  const finishAll = async () => {
    for (let quiet = 0; quiet < 3;) {
      quiet = (await isLoading()) ? 0 : quiet + 1;
      await page.evaluate(() => window.finishLoading());
      await page.waitForTimeout(30);
    }
  };

  const opened = openBook(page, bytes, undefined, SCROLLED);
  await expect.poll(isLoading).toBe(true);
  await page.setViewportSize({ width: HEIGHT, height: 412 });
  await page.evaluate(() => window.reader.setStyles({ paint: 'html { color: teal }' }));
  await touchTap(page, 300, 200);
  await page.setViewportSize({ width: 412, height: HEIGHT });
  await finishAll();
  await opened;
  expect(await settledPosition(page)).toMatchObject({ reason: 'open', chapterIndex: 0 });

  // Switch back and forth while neither layout can finish.
  const jumped = page.evaluate(() => window.reader.goTo(3));
  await expect.poll(isLoading).toBe(true);
  const switches = page.evaluate(() =>
    Promise.all(
      (['paginated', 'scrolled', 'paginated', 'scrolled'] as const).map((flow) =>
        window.reader.setPreferences({ ...window.preferences, flow }),
      ),
    ),
  );
  await page.setViewportSize({ width: HEIGHT, height: 412 });
  await finishAll();
  await Promise.all([jumped, switches]);
  await finishAll();
  expect(await settledPosition(page)).toMatchObject({ chapterIndex: 3 });

  // Close while the next chapter is loading.
  void page.evaluate(() => window.reader.goTo(0));
  await expect.poll(isLoading).toBe(true);
  await page.evaluate(() => window.reader.destroy());
  await page.evaluate(() => window.finishLoading());
  await page.waitForTimeout(100);
});

test('closes cleanly at any moment and frees every object URL', async ({ page }) => {
  const liveUrls = await trackObjectUrls(page);
  const { bytes } = createSyntheticEpub({
    chapters: 12,
    paragraphsPerChapter: 5,
    firstChapterExtra: '<img src="../images/cover.png"/>',
  });
  for (const delay of [0, 5, 20, 60, 150]) {
    await openBook(page, bytes, undefined, { ...SCROLLED, animatePageTurns: true });
    await page.evaluate(async (wait) => {
      void window.reader.next();
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (wait % 20 === 0)
        void window.reader.setPreferences({ ...window.preferences, flow: 'paginated' });
      window.reader.destroy();
    }, delay);
    await page.waitForTimeout(100);
    expect(await liveUrls()).toBe(0);
  }
});

test('never gives books permission to run scripts', async ({ page }) => {
  for (const flow of ['paginated', 'scrolled'] as const) {
    await openBook(page, createSyntheticEpub().bytes, undefined, { preferences: { flow } });
    // Continuous scrolling loads the next chapter right after the first.
    const count = flow === 'scrolled' ? 2 : 1;
    await expect.poll(() => chapterFrames(page).length).toBe(count);
    for (const frame of chapterFrames(page)) {
      const permissions = await frame.evaluate(() => window.frameElement?.getAttribute('sandbox'));
      expect(permissions).toBe('allow-same-origin');
    }
  }
});
