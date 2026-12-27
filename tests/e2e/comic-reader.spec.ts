import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { sha256Of } from '../fixtures/images';
import { createRar } from '../fixtures/rar';
import { SOLID_7Z } from '../fixtures/seven-zip';
import {
  comicFilesWithInfo,
  comicPageSize,
  createStripCbz,
  LANTERN_INFO,
  OVERSIZED_PAGE,
  READER_PAGES,
  readerPages,
  STRIP,
  stripColorAt,
  WIDE_PAGE,
} from '../fixtures/synthetic-comic';
import { tapPage } from './book-helpers';
import {
  chooseMode,
  chooseSetting,
  comicFile,
  countUrls,
  DESKTOP,
  expectPages,
  hideControls,
  openComic,
  openComicFromLibrary,
  PHONE,
  readerComic,
  showControls,
  shownPages,
  startCountingUrls,
  trackUrls,
  viewer,
} from './comic-helpers';
import { expect, test } from './fixtures';
import { drag, pinch, touch } from './touch-helpers';

/*
 * Runs on the dev server and on the production bundle, because each finds the worker and the WASM
 * files in its own way.
 */

test.use({ viewport: PHONE, hasTouch: true });

const TITLE = 'Tide Tables';
const manga = () => readerComic(TITLE);
const counter = (page: Page) => page.getByRole('contentinfo');
const slider = (page: Page) => page.getByRole('slider', { name: 'Page' });
const lightbox = (page: Page) => page.getByRole('dialog', { name: 'Image viewer' });

/** Swipes across a part of the screen: negative numbers mean left or up. */
const swipe = (page: Page, x: number, y: number) => {
  const { width, height } = page.viewportSize() ?? PHONE;
  const middle = { x: width / 2, y: height / 2 };
  const from = { x: middle.x - (x * width) / 2, y: middle.y - (y * height) / 2 };
  return touch(page, drag(from, { x: from.x + x * width, y: from.y + y * height }));
};

/** Moves the slider like somebody who lets go of it at the end. */
const scrubTo = (page: Page, pageNumber: number) => slider(page).fill(String(pageNumber));

/** Until the position has been stored. */
const waitForSave = (page: Page) => page.waitForTimeout(700);

test.describe('reading modes', () => {
  test('manga: left is forward, for taps, keys, swipes and the slider', async ({ page }) => {
    await openComic(page, manga(), TITLE);
    await expect(counter(page)).toHaveText('1 / 12');
    await tapPage(page, 0.1);
    await expectPages(page, [1]);
    await page.keyboard.press('ArrowLeft');
    await expectPages(page, [2]);
    await expect(counter(page)).toHaveText('3 / 12');
    await tapPage(page, 0.9);
    await expectPages(page, [1]);
    await page.keyboard.press('ArrowRight');
    await expectPages(page, [0]);
    // There is nothing before the first page.
    await page.keyboard.press('ArrowRight');
    await expectPages(page, [0]);

    // The finger pulls the next page in from the left.
    await swipe(page, 0.6, 0);
    await expectPages(page, [1]);
    await swipe(page, -0.6, 0);
    await expectPages(page, [0]);

    await showControls(page);
    await expect(page.getByText('Page 1 / 12')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Table of contents' })).toHaveCount(0);
    const box = await slider(page).boundingBox();
    if (!box) throw new Error('The slider is not visible');
    // The end is on the left.
    await page.mouse.click(box.x + 3, box.y + box.height / 2);
    await expectPages(page, [11]);
    await expect(page.getByText('Page 12 / 12')).toBeVisible();
  });

  test('comic: right is forward', async ({ page }) => {
    await openComic(page, manga(), TITLE);
    await chooseMode(page, 'Comic (LTR)');
    await tapPage(page, 0.9);
    await expectPages(page, [1]);
    await page.keyboard.press('ArrowRight');
    await expectPages(page, [2]);
    await swipe(page, -0.6, 0);
    await expectPages(page, [3]);
    await tapPage(page, 0.1);
    await expectPages(page, [2]);
    await page.keyboard.press('ArrowLeft');
    await expectPages(page, [1]);

    await showControls(page);
    const box = await slider(page).boundingBox();
    if (!box) throw new Error('The slider is not visible');
    await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
    await expectPages(page, [11]);
  });

  test('vertical pages: one whole page at a time, up and down', async ({ page }) => {
    await openComic(page, manga(), TITLE);
    await chooseMode(page, 'Vertical Pages');
    await tapPage(page, 0.5, 0.9);
    const [second] = await expectPages(page, [1]);
    await page.keyboard.press('ArrowDown');
    const [third] = await expectPages(page, [2]);
    // Snapped to exactly the same place, which is the middle of the screen.
    for (const shown of [second, third]) {
      expect((shown?.y ?? NaN) + (shown?.height ?? NaN) / 2).toBeCloseTo(PHONE.height / 2, 0);
    }
    await swipe(page, 0, -0.6);
    await expectPages(page, [3]);
    await swipe(page, 0, 0.6);
    await expectPages(page, [2]);
    await tapPage(page, 0.5, 0.1);
    await expectPages(page, [1]);
    await page.keyboard.press('ArrowUp');
    await expectPages(page, [0]);
    await expect(counter(page)).toHaveText('1 / 12');
  });

  test('webtoon: one strip without gaps, and exactly the same place after a reload', async ({
    page,
  }) => {
    await openComic(page, manga(), TITLE);
    await chooseMode(page, 'Webtoon');
    await expect(counter(page)).toHaveCount(0);
    const boxes = await viewer(page)
      .locator('[data-page]')
      .evaluateAll((pages) =>
        pages.map((element) => {
          const { top, bottom, left, width } = element.getBoundingClientRect();
          return { top, bottom, left, width };
        }),
      );
    expect(boxes).toHaveLength(12);
    boxes.slice(1).forEach(({ top }, index) => expect(top).toBe(boxes[index]?.bottom));
    for (const { left, width } of boxes) expect([left, width]).toEqual([0, PHONE.width]);

    await page.mouse.wheel(0, 1000);
    await page.mouse.wheel(0, 700);
    await expect.poll(() => shownPages(page).then(([first]) => first?.index)).toBe(2);
    const shown = await expectPages(page, [2, 3, 4]);
    await waitForSave(page);
    await page.reload();
    expect(await expectPages(page, [2, 3, 4])).toEqual(shown);

    // Taps at the sides do nothing, keys move almost one screen.
    await tapPage(page, 0.1);
    await tapPage(page, 0.9);
    await page.waitForTimeout(400);
    expect(await shownPages(page)).toEqual(shown);
    await page.keyboard.press('ArrowRight');
    const movedBy = async () => {
      const [before, now] = [shown, await shownPages(page)].map((pages) =>
        pages.find(({ index }) => index === 4),
      );
      return Math.round((before?.y ?? NaN) - (now?.y ?? NaN));
    };
    await expect.poll(movedBy).toBeGreaterThanOrEqual(Math.floor(PHONE.height * 0.9));
    expect(await movedBy()).toBeLessThanOrEqual(Math.ceil(PHONE.height * 0.9));
    // The browser scrolls with these on its own.
    await page.keyboard.press('End');
    await expect.poll(async () => (await shownPages(page)).at(-1)?.index).toBe(11);
    await waitForSave(page);
    await page.reload();
    await expect.poll(async () => (await shownPages(page)).at(-1)?.index).toBe(11);
    await showControls(page);
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect(page.getByRole('listitem').getByText('Finished').first()).toBeVisible();
  });
});

test('goes on from the right mode, page and settings after a restart', async ({ page }) => {
  await openComic(page, readerComic(TITLE, { Manga: 'No' }), TITLE);
  // The file says that it is no manga.
  await page.keyboard.press('ArrowRight');
  await expectPages(page, [1]);
  await chooseSetting(page, 'Page Layout', 'Background', 'Theme');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expectPages(page, [3]);
  await waitForSave(page);

  await page.reload();
  await expectPages(page, [3]);
  await showControls(page);
  await page.getByRole('button', { name: 'Back to library' }).click();
  await page.getByRole('region', { name: 'Continue Reading' }).getByRole('button').first().click();
  await expectPages(page, [3]);
  await expect(page.locator('[data-comic-mode]')).toHaveAttribute('data-comic-mode', 'comic-ltr');
  await expect(page.locator('[data-comic-mode]')).toHaveClass(/bg-bg/);

  await chooseMode(page, 'Manga (RTL)');
  await expectPages(page, [3]);
  await page.reload();
  await expectPages(page, [3]);
  await page.keyboard.press('ArrowLeft');
  await expectPages(page, [4]);
});

test('opening a comic is no progress', async ({ page }) => {
  await openComic(page, manga(), TITLE);
  await waitForSave(page);
  await showControls(page);
  await page.getByRole('button', { name: 'Back to library' }).click();
  await openComicFromLibrary(page, TITLE);
  await expectPages(page, [0]);
  await page.keyboard.press('ArrowLeft');
  await expectPages(page, [1]);
  await waitForSave(page);
  // Neither is looking at it in another mode, on another screen.
  await chooseMode(page, 'Webtoon');
  await page.setViewportSize(DESKTOP);
  await chooseMode(page, 'Manga (RTL)');
  await expectPages(page, [1, 2]);
  await waitForSave(page);
  await page.setViewportSize(PHONE);
  await page.reload();
  await expectPages(page, [1]);
});

test('keeps at most four pages in memory, and none after closing', async ({ page }) => {
  await trackUrls(page);
  await openComic(page, manga(), TITLE);
  await showControls(page);
  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(page.getByRole('list', { name: 'All books' })).toBeVisible();
  await page.waitForTimeout(300);

  await startCountingUrls(page);
  await openComicFromLibrary(page, TITLE);
  await expectPages(page, [0]);
  for (let index = 1; index < 5; index += 1) {
    await page.keyboard.press('ArrowLeft');
    await expectPages(page, [index]);
    await expect.poll(async () => (await countUrls(page)).live).toBe(4);
  }
  await showControls(page);
  for (const [number, live] of [
    [10, 4],
    [1, 3],
    [10, 4],
    [12, 2],
    [3, 4],
  ] as const) {
    await scrubTo(page, number);
    await expectPages(page, [number - 1]);
    await expect.poll(async () => (await countUrls(page)).live).toBe(live);
  }
  expect((await countUrls(page)).peak).toBe(4);
  const { revoked } = await countUrls(page);

  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(page.getByRole('list', { name: 'All books' })).toBeVisible();
  const covers = await page
    .locator('img[src^="blob:"]')
    .evaluateAll((images) => new Set(images.map((image) => image.getAttribute('src'))).size);
  await expect.poll(async () => (await countUrls(page)).live).toBe(covers);
  expect((await countUrls(page)).revoked).toBeGreaterThanOrEqual(revoked + 4);
});

test('a webtoon stays within the same limit', async ({ page }) => {
  await trackUrls(page);
  await openComic(page, manga(), TITLE);
  await chooseMode(page, 'Webtoon');
  await startCountingUrls(page);
  for (let count = 0; count < 12; count += 1) {
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(80);
  }
  await expect.poll(async () => (await shownPages(page)).at(-1)?.index).toBe(11);
  await expect
    .poll(async () => (await shownPages(page)).every((shown) => shown.imageWidth > 0))
    .toBe(true);
  const { live, peak } = await countUrls(page);
  expect(live).toBeLessThanOrEqual(4);
  expect(peak).toBeLessThanOrEqual(4);
});

test.describe('wide pages', () => {
  const goToWidePage = async (page: Page) => {
    await showControls(page);
    await scrubTo(page, WIDE_PAGE + 1);
    const [wide] = await expectPages(page, [WIDE_PAGE]);
    await hideControls(page);
    if (!wide) throw new Error('The wide page is missing');
    return wide;
  };

  test('fill the height of a phone and start on the right in a manga', async ({ page }) => {
    await openComic(page, manga(), TITLE);
    const wide = await goToWidePage(page);
    expect(wide.height).toBeCloseTo(PHONE.height, 0);
    expect(wide.width).toBeCloseTo((PHONE.height * 1600) / 900, 0);
    const start = Math.round(PHONE.width - wide.width);
    expect(Math.round(wide.x)).toBe(start);

    // A slow finger moves it by just as much, without turning the page.
    await touch(page, drag({ x: 100, y: 450 }, { x: 260, y: 450 }), 40);
    const [panned] = await expectPages(page, [WIDE_PAGE]);
    expect(panned?.x).toBeGreaterThan(start + 100);
    expect(panned?.x).toBeLessThan(0);

    // To its other edge. A finger that goes a little too far does not turn the page.
    for (let left = panned?.x ?? NaN; left < -1; left = (await shownPages(page))[0]?.x ?? NaN) {
      const distance = Math.min(300, 30 - left);
      await touch(page, drag({ x: 50, y: 450 }, { x: 50 + distance, y: 450 }), 40);
      await expectPages(page, [WIDE_PAGE]);
    }
    expect((await shownPages(page))[0]?.x).toBeCloseTo(0, 0);
    // Past that edge comes the next page, and back again its end.
    await expectPages(page, [WIDE_PAGE]);
    await swipe(page, 0.6, 0);
    await expectPages(page, [WIDE_PAGE + 1]);
    await swipe(page, -0.6, 0);
    const [end] = await expectPages(page, [WIDE_PAGE]);
    expect(Math.round(end?.x ?? NaN)).toBe(0);
  });

  test('keys show every part of them before the page turns', async ({ page }) => {
    await openComic(page, manga(), TITLE);
    const wide = await goToWidePage(page);
    const seen = [Math.round(wide.x)];
    for (let count = 0; count < 4; count += 1) {
      await page.keyboard.press('ArrowLeft');
      const [shown] = await expectPages(page, [WIDE_PAGE]);
      seen.push(Math.round(shown?.x ?? NaN));
    }
    expect(seen.at(-1)).toBe(0);
    seen.slice(1).forEach((x, index) => {
      expect(x - (seen[index] ?? NaN)).toBeGreaterThan(0);
      expect(x - (seen[index] ?? NaN)).toBeLessThanOrEqual(PHONE.width);
    });
    await page.keyboard.press('ArrowLeft');
    await expectPages(page, [WIDE_PAGE + 1]);
    await page.keyboard.press('ArrowRight');
    const [end] = await expectPages(page, [WIDE_PAGE]);
    expect(Math.round(end?.x ?? NaN)).toBe(0);
  });

  test('start on the left in a comic, and never at the wrong place after a swipe', async ({
    page,
  }) => {
    await openComic(page, manga(), TITLE);
    await chooseMode(page, 'Comic (LTR)');
    await showControls(page);
    await scrubTo(page, WIDE_PAGE);
    await expectPages(page, [WIDE_PAGE - 1]);
    // A fast swipe has enough momentum to go on into the page.
    await touch(page, drag({ x: 380, y: 450 }, { x: 60, y: 450 }), 8);
    const [wide] = await expectPages(page, [WIDE_PAGE]);
    expect(Math.round(wide?.x ?? NaN)).toBe(0);
  });

  test('fit on the screen if the reader prefers that', async ({ page }) => {
    await openComic(page, manga(), TITLE);
    await chooseSetting(page, 'Page Layout', 'Wide Pages on a Tall Screen', 'Whole Page');
    const wide = await goToWidePage(page);
    expect([wide.x, wide.width]).toEqual([0, PHONE.width]);
    await page.keyboard.press('ArrowLeft');
    await expectPages(page, [WIDE_PAGE + 1]);
  });

  test('can be panned sideways between vertical pages', async ({ page }) => {
    await openComic(page, manga(), TITLE);
    await chooseMode(page, 'Vertical Pages');
    const wide = await goToWidePage(page);
    expect(Math.round(wide.x)).toBe(Math.round(PHONE.width - wide.width));
    await touch(page, drag({ x: 100, y: 450 }, { x: 260, y: 450 }), 40);
    const [panned] = await expectPages(page, [WIDE_PAGE]);
    expect(panned?.x).toBeGreaterThan(wide.x + 100);
    await swipe(page, 0, -0.6);
    await expectPages(page, [WIDE_PAGE + 1]);
  });
});

test('shows two pages on a wide screen, but the cover and wide pages alone', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await openComic(page, manga(), TITLE);
  const turn = async (indices: number[]) => {
    await page.keyboard.press('ArrowLeft');
    return expectPages(page, indices);
  };
  const [second, third] = await turn([1, 2]);
  // Read from the right, side by side, and equally high.
  expect(second?.x).toBeCloseTo((third?.x ?? NaN) + (third?.width ?? NaN), 0);
  expect(second?.height).toBeCloseTo(DESKTOP.height, 0);
  expect(third?.height).toBeCloseTo(DESKTOP.height, 0);
  await showControls(page);
  await expect(page.getByText('Pages 2–3 / 12')).toBeVisible();
  await hideControls(page);
  await turn([3, 4]);
  await turn([WIDE_PAGE]);
  await turn([6, 7]);

  await chooseMode(page, 'Comic (LTR)');
  const [seventh, eighth] = await expectPages(page, [6, 7]);
  expect(eighth?.x).toBeCloseTo((seventh?.x ?? NaN) + (seventh?.width ?? NaN), 0);
  await showControls(page);
  await scrubTo(page, 1);
  await expectPages(page, [0]);
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await page.getByRole('tab', { name: 'Page Layout' }).click();
  await page.getByText('Show the cover alone').click();
  await page.keyboard.press('Escape');
  await expectPages(page, [0, 1]);
  await hideControls(page);
  await chooseSetting(page, 'Page Layout', 'Pages Side by Side', 'Always One');
  await expectPages(page, [0]);
});

test.describe('the original of a page', () => {
  const goToOversizedPage = async (page: Page) => {
    await openComic(page, manga(), TITLE);
    await showControls(page);
    await scrubTo(page, OVERSIZED_PAGE + 1);
    const [shown] = await expectPages(page, [OVERSIZED_PAGE]);
    // What is on the screen is only a smaller copy.
    expect(shown?.imageWidth).toBeLessThan(READER_PAGES[OVERSIZED_PAGE]?.width ?? 0);
    expect(shown?.imageWidth).toBeGreaterThan(2800);
    await hideControls(page);
  };

  const expectOriginal = async (page: Page) => {
    await expect(lightbox(page)).toBeVisible();
    // Nothing but the image.
    await expect(lightbox(page).getByRole('button', { name: 'Close' })).toBeHidden();
    const isCovered = (x: number, y: number) =>
      page.evaluate(([left, top]) => !!document.elementFromPoint(left, top)?.closest('dialog'), [
        x,
        y,
      ] as const);
    // Also if the controls of the reader are still there, they are below the image.
    for (const y of [20, 450, 900]) expect(await isCovered(380, y)).toBe(true);
    // The second tap of a double tap must not count as one in here.
    await page.waitForTimeout(400);
    await tapPage(page, 0.5);
    await expect(lightbox(page).getByRole('button', { name: 'Close' })).toBeVisible();
    await expect(lightbox(page)).toContainText('2900 × 4200');

    const downloading = page.waitForEvent('download');
    await lightbox(page).getByRole('button', { name: 'Lossless Export' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(`page ${OVERSIZED_PAGE + 1}.png`);
    const original = readerPages()[OVERSIZED_PAGE] ?? new Uint8Array();
    expect(sha256Of(await readFile(await download.path()))).toBe(sha256Of(original));
  };

  test('opens after a double tap, exports every byte, and returns to the page', async ({
    page,
  }) => {
    await trackUrls(page);
    await goToOversizedPage(page);
    const { live } = await countUrls(page);
    // On the side that would turn the page.
    const { width, height } = PHONE;
    await page.touchscreen.tap(width * 0.1, height / 2);
    await page.touchscreen.tap(width * 0.1, height / 2);
    await expectOriginal(page);

    await page.keyboard.press('Escape');
    await expect(lightbox(page)).toHaveCount(0);
    await expectPages(page, [OVERSIZED_PAGE]);
    await expect(slider(page)).toBeHidden();
    // That of the download is free as soon as it had time to start.
    await expect.poll(async () => (await countUrls(page)).live, { timeout: 70_000 }).toBe(live);
  });

  test('opens after a pinch, and Back leads to the page with its controls', async ({ page }) => {
    await goToOversizedPage(page);
    await showControls(page);
    await touch(page, pinch({ x: 200, y: 450 }, 60, 200));
    await expectOriginal(page);
    await page.goBack();
    await expect(lightbox(page)).toHaveCount(0);
    await expectPages(page, [OVERSIZED_PAGE]);
    await expect(slider(page)).toBeVisible();
    await tapPage(page, 0.1);
    await expectPages(page, [OVERSIZED_PAGE + 1]);
  });

  test('is that of the tapped page if there are two', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openComic(page, manga(), TITLE);
    await page.keyboard.press('ArrowLeft');
    await expectPages(page, [1, 2]);
    // In a manga, the left page is the second one.
    await page.mouse.dblclick(700, 450);
    await expect(lightbox(page)).toBeVisible();
    await page.waitForTimeout(400);
    await tapPage(page, 0.5);
    await expect(lightbox(page)).toContainText('602 × 900');
  });
});

test.describe('other archives', () => {
  for (const { kind, file, title } of [
    {
      kind: '7z, unpacked by libarchive',
      file: () => comicFile('orchard.cb7', SOLID_7Z.bytes),
      title: 'The Glass Orchard',
    },
    {
      kind: 'RAR5, read page by page by libarchive',
      file: () => comicFile('lantern.cbr', createRar(comicFilesWithInfo(), { format: 'rar5' })),
      title: LANTERN_INFO.Title ?? '',
    },
    {
      kind: 'solid RAR4, unpacked by UnRAR',
      file: () =>
        comicFile(
          'Night_Train.cbr',
          createRar(comicFilesWithInfo(null), { format: 'rar4', isSolid: true }),
        ),
      title: 'Night Train',
    },
  ]) {
    test(`shows every page of ${kind}`, async ({ page }) => {
      await openComic(page, file(), title);
      for (let index = 0; index < 4; index += 1) {
        const [shown] = await expectPages(page, [index]);
        expect(shown?.imageWidth).toBe(comicPageSize(index + 1).width);
        await page.keyboard.press('ArrowLeft');
      }
    });
  }
});

test('shows a very long strip sharp and complete', async ({ page }) => {
  await openComic(page, comicFile('strip.cbz', createStripCbz({ Title: 'Falling' })), 'Falling');
  await chooseMode(page, 'Webtoon');
  await showControls(page);
  await scrubTo(page, 2);
  const [strip] = await expectPages(page, [1]);
  expect(strip?.height).toBe(Math.round((PHONE.width * STRIP.height) / STRIP.width));
  // One copy with all pieces, instead of one that is only 182 pixels wide.
  expect(strip?.imageWidth).toBeGreaterThan(2 * STRIP.width);
  await hideControls(page);

  // The colour tells which line of the strip is where on the screen.
  const zoom = PHONE.width / STRIP.width;
  for (let count = 0; count < 5; count += 1) {
    const [top] = await shownPages(page);
    const image = await page.screenshot();
    const colors = await page.evaluate(
      async ([data, height]) => {
        const picture = await createImageBitmap(await (await fetch(data)).blob());
        const context = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
        context?.drawImage(picture, 0, 0);
        const { data: line } = context?.getImageData(200, 0, 1, height) ?? { data: [] };
        return Array.from({ length: height }, (_, y) => [...line.slice(y * 4, y * 4 + 3)]);
      },
      [`data:image/png;base64,${image.toString('base64')}`, PHONE.height] as const,
    );
    colors.forEach(([red = NaN, green, blue = NaN], y) => {
      const [expected] = stripColorAt((y - (top?.y ?? NaN)) / zoom);
      expect(Math.abs(red - expected), `line ${y} of screen ${count}`).toBeLessThanOrEqual(3);
      expect(Math.abs((green ?? NaN) - 80)).toBeLessThanOrEqual(3);
      expect(Math.abs(blue - 200)).toBeLessThanOrEqual(3);
    });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expectPages(page, [1]);
  }
});
