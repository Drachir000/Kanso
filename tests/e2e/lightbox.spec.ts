import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { PHOTO, PLATE, sha256Of } from '../fixtures/images';
import { ILLUSTRATED_BOOK, VERTICAL_BOOK } from '../fixtures/synthetic-epub';
import {
  boxInBook,
  chapterFrame,
  dragMouse,
  epubFile,
  importBooks,
  openFromLibrary,
  positionInBook,
  readerPosition,
  tapPage,
  visibleParagraphs,
} from './book-helpers';
import { countNewObjectUrls } from './engine-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';
import { drag, pinch, touch, type Finger } from './touch-helpers';

const SCREEN = { width: 412, height: 915 };
const CENTER: Finger = { x: SCREEN.width / 2, y: SCREEN.height / 2 };

test.use({ trace: BOOK_TRACE, viewport: SCREEN, hasTouch: true });

async function openBook(page: Page, options?: Parameters<typeof epubFile>[1]): Promise<void> {
  await page.goto('/');
  await importBooks(page, epubFile('book.epub', { ...ILLUSTRATED_BOOK, ...options }));
  await openFromLibrary(page, options?.title ?? 'The Quiet Harbour');
}

const viewer = (page: Page) => page.getByRole('dialog', { name: 'Image viewer' });
const viewerButton = (page: Page, name: string) => viewer(page).getByRole('button', { name });
const readerControls = (page: Page) => page.getByRole('button', { name: 'Back to library' });

/** Opens the image and waits until taps count, which they do not right after it appeared. */
async function openImage(page: Page, selector = 'img, image'): Promise<void> {
  const { x, y } = await boxInBook(page, selector);
  await page.mouse.click(x, y);
  await expect(viewer(page)).toBeVisible();
  await expect.poll(() => imageState(page)).toMatchObject({ isLoaded: true });
  await page.waitForTimeout(350);
}

async function expectClosed(page: Page): Promise<void> {
  await expect(viewer(page)).toHaveCount(0);
  // The browser goes back in its history a moment later.
  const panel = () => page.evaluate(() => (history.state as { panel?: unknown } | null)?.panel);
  await expect.poll(panel).toBeUndefined();
}

/** How large the image is, and where the middle of it is, measured from the middle of the screen. */
const imageState = (page: Page) =>
  viewer(page)
    .locator('img')
    .evaluate((image: HTMLImageElement) => {
      const box = image.getBoundingClientRect();
      return {
        isLoaded: image.complete && image.naturalWidth > 0,
        scale: box.width / image.offsetWidth,
        x: box.left + box.width / 2 - window.innerWidth / 2,
        y: box.top + box.height / 2 - window.innerHeight / 2,
      };
    });

/** After all animations. */
async function settledImage(page: Page) {
  await page.waitForTimeout(450);
  return imageState(page);
}

/** Which part of the image is at a point of the screen, from -0.5 to 0.5. */
async function partAt(page: Page, point: Finger) {
  const { scale, x, y } = await settledImage(page);
  return {
    x: (point.x - CENTER.x - x) / scale / SCREEN.width,
    y: (point.y - CENTER.y - y) / scale / SCREEN.height,
  };
}

test('shows an illustration and nothing else, and saves exactly the original file', async ({
  page,
}) => {
  await openBook(page);
  const before = await readerPosition(page);
  const liveUrls = await countNewObjectUrls(page);

  await openImage(page);
  // Black up to the edges, and neither the toolbar nor the page shows through.
  await expect(viewerButton(page, 'Close')).toBeHidden();
  await expect(viewerButton(page, 'Lossless Export')).toBeHidden();
  await expect(page.getByRole('status')).toBeEmpty();
  expect(await colorsAtTheEdges(page)).toEqual(['0,0,0', '0,0,0', '0,0,0', '0,0,0']);

  await page.mouse.click(CENTER.x, CENTER.y);
  await expect(viewerButton(page, 'Close')).toBeVisible();
  const size = `${Math.round(PLATE.bytes.length / 1000)} KB`;
  await expect(viewer(page).getByText(`480 × 720 · PNG · ${size}`)).toBeVisible();

  const downloading = page.waitForEvent('download');
  await viewerButton(page, 'Lossless Export').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(PLATE.name);
  expect(sha256Of(await readFile(await download.path()))).toBe(PLATE.sha256);
  await expect(viewer(page).getByRole('status')).toHaveText(`Saved as ${PLATE.name}`);

  await page.mouse.click(CENTER.x, CENTER.y);
  await expect(viewerButton(page, 'Close')).toBeHidden();
  await page.mouse.click(CENTER.x, CENTER.y);
  await viewerButton(page, 'Close').click();
  await expectClosed(page);
  await expect(readerControls(page)).toBeHidden();
  expect(await readerPosition(page)).toEqual(before);
  // Those of the viewer are free at once, and that of the download once it had time to start.
  await expect.poll(liveUrls, { timeout: 15_000 }).toBe(0);
});

for (const [name, options, isScrolled] of [
  ['separate pages', {}, false],
  ['continuous scrolling', {}, true],
  ['vertical text', VERTICAL_BOOK, false],
] as const) {
  test(`returns to the same place in a book with ${name}`, async ({ page }) => {
    await openBook(page, options);
    if (isScrolled) {
      await tapPage(page, 0.5, 0.75);
      await page.getByRole('button', { name: 'Reading settings' }).click();
      const settings = page.getByRole('dialog', { name: 'Reading settings' });
      await settings.getByRole('tab', { name: 'Reading Mode' }).click();
      await settings.getByText('Continuous Scroll', { exact: true }).click();
      await page.keyboard.press('Escape');
      await expectClosed(page);
      await tapPage(page, 0.5, 0.75);
      await expect(readerControls(page)).toBeHidden();
    }
    const before = await readerPosition(page);

    for (const close of [
      () => page.keyboard.press('Escape'),
      () => page.goBack(),
      async () => {
        await page.mouse.click(CENTER.x, CENTER.y);
        await viewerButton(page, 'Close').click();
      },
    ]) {
      await openImage(page);
      // Neither of these may reach the page behind the image.
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await close();
      await expectClosed(page);
      await expect(readerControls(page)).toBeHidden();
      expect(await readerPosition(page)).toEqual(before);
    }
    // Back leaves the book again now.
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  });
}

test('opens when two fingers spread on an illustration, without moving the page', async ({
  page,
}) => {
  await openBook(page);
  const before = await readerPosition(page);
  const plate = await boxInBook(page, 'img');

  await touch(page, pinch(plate, 40, 160));
  await expect(viewer(page)).toBeVisible();
  await expect(viewerButton(page, 'Close')).toBeHidden();
  await page.keyboard.press('Escape');
  await expectClosed(page);
  expect(await readerPosition(page)).toEqual(before);

  // The first finger already moves the page a little before the second one comes down.
  const [apart = []] = pinch(plate, 160, 160);
  const [finger = plate] = apart;
  const client = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Finger[]) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: touchPoints.map((point, id) => ({ ...point, id })),
    });
  await send('touchStart', [{ x: finger.x + 90, y: finger.y }]);
  await send('touchMove', [{ x: finger.x + 60, y: finger.y }]);
  await send('touchStart', [
    { x: finger.x + 60, y: finger.y },
    { ...plate, x: plate.x + 10 },
  ]);
  await send('touchMove', apart);
  await expect(viewer(page)).toBeVisible();
  // One finger stays longer than the other.
  await send('touchEnd', [finger]);
  await send('touchMove', [{ x: finger.x - 50, y: finger.y }]);
  await send('touchEnd', []);
  await page.keyboard.press('Escape');
  await expectClosed(page);
  expect(await readerPosition(page)).toEqual(before);

  // Pinching text or closing two fingers does nothing.
  await touch(page, pinch({ x: 200, y: 700 }, 40, 160));
  await touch(page, pinch(plate, 160, 60));
  await page.waitForTimeout(200);
  await expect(viewer(page)).toHaveCount(0);
  expect(await readerPosition(page)).toEqual(before);
});

test('zooms and moves with fingers', async ({ page }) => {
  await openBook(page);
  await openImage(page);

  // Around the fingers, not around the middle.
  const point = { x: 150, y: 400 };
  const part = await partAt(page, point);
  await touch(page, pinch(point, 60, 180));
  const zoomed = await settledImage(page);
  expect(zoomed.scale).toBeGreaterThan(2.5);
  expect(zoomed.scale).toBeLessThan(3.2);
  const partAfter = await partAt(page, point);
  expect(partAfter.x).toBeCloseTo(part.x, 1);
  expect(partAfter.y).toBeCloseTo(part.y, 1);

  // A finger moves the image, but only up to its edge.
  await touch(page, drag({ x: 300, y: 500 }, { x: 250, y: 470 }), 40);
  const moved = await settledImage(page);
  expect(moved.scale).toBeCloseTo(zoomed.scale);
  expect(moved.x).toBeLessThan(zoomed.x);
  expect(moved.y).toBeLessThan(zoomed.y);
  for (let i = 0; i < 6; i += 1) await touch(page, drag({ x: 60, y: 450 }, { x: 390, y: 450 }));
  const atEdge = await settledImage(page);
  expect(atEdge.x).toBeCloseTo((SCREEN.width * (zoomed.scale - 1)) / 2, 0);

  // Never more than eight times.
  for (let i = 0; i < 3; i += 1) await touch(page, pinch(CENTER, 40, 380));
  expect((await settledImage(page)).scale).toBeCloseTo(8);

  // A swipe down moves an enlarged image instead of closing it.
  await touch(page, drag({ x: 200, y: 200 }, { x: 200, y: 800 }));
  await expect(viewer(page)).toBeVisible();

  await doubleTap(page, CENTER);
  expect(await settledImage(page)).toMatchObject({ scale: 1, x: 0, y: 0 });
  await doubleTap(page, CENTER);
  expect((await settledImage(page)).scale).toBeCloseTo(2.5);
  // None of all this was a single tap.
  await expect(viewerButton(page, 'Close')).toBeHidden();
});

test('closes when the image is pinched away or swiped down', async ({ page }) => {
  await openBook(page);
  const before = await readerPosition(page);

  await openImage(page);
  await touch(page, pinch(CENTER, 200, 175));
  expect(await settledImage(page)).toMatchObject({ scale: 1, x: 0, y: 0 });
  await touch(page, pinch(CENTER, 300, 100));
  await expectClosed(page);

  await openImage(page);
  // Too short and slow, up, and to the side.
  await touch(page, drag(CENTER, { x: CENTER.x, y: CENTER.y + 60 }), 60);
  await touch(page, drag(CENTER, { x: CENTER.x, y: CENTER.y - 300 }));
  await touch(page, drag({ x: 380, y: 450 }, { x: 40, y: 470 }));
  expect(await settledImage(page)).toMatchObject({ scale: 1, x: 0, y: 0 });
  await expect(viewerButton(page, 'Close')).toBeHidden();
  await touch(page, drag(CENTER, { x: CENTER.x + 20, y: CENTER.y + 260 }));
  await expectClosed(page);
  expect(await readerPosition(page)).toEqual(before);
});

test('zooms with the wheel and moves with the mouse', async ({ page }) => {
  await openBook(page);
  const before = await readerPosition(page);
  await openImage(page);

  const cursor = { x: 120, y: 380 };
  await page.mouse.move(cursor.x, cursor.y);
  // Until then, the image is less high than the screen and stays in the middle.
  for (let i = 0; i < 3; i += 1) await page.mouse.wheel(0, -120);
  const part = await partAt(page, cursor);
  for (let i = 0; i < 3; i += 1) await page.mouse.wheel(0, -120);
  const zoomed = await settledImage(page);
  expect(zoomed.scale).toBeCloseTo(Math.exp(720 / 500), 1);
  const partAfter = await partAt(page, cursor);
  expect(partAfter.x).toBeCloseTo(part.x, 2);
  expect(partAfter.y).toBeCloseTo(part.y, 2);

  await page.mouse.down();
  await page.mouse.move(cursor.x + 30, cursor.y + 10, { steps: 5 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  expect((await settledImage(page)).x).toBeGreaterThan(zoomed.x);

  for (let i = 0; i < 15; i += 1) await page.mouse.wheel(0, -200);
  expect((await settledImage(page)).scale).toBeCloseTo(8);
  // Back to the whole image, but the wheel never closes it.
  for (let i = 0; i < 20; i += 1) await page.mouse.wheel(0, 200);
  expect(await settledImage(page)).toMatchObject({ scale: 1, x: 0, y: 0 });
  await expect(viewer(page)).toBeVisible();

  await page.mouse.dblclick(CENTER.x, CENTER.y);
  expect((await settledImage(page)).scale).toBeCloseTo(2.5);
  await page.mouse.dblclick(CENTER.x, CENTER.y);
  expect((await settledImage(page)).scale).toBe(1);
  await expect(viewerButton(page, 'Close')).toBeHidden();
  await page.keyboard.press('Escape');
  await expectClosed(page);
  expect(await readerPosition(page)).toEqual(before);
});

test('can be used with the keyboard alone', async ({ page }) => {
  await openBook(page);
  await openImage(page);
  await page.keyboard.press('Enter');
  await expect(viewerButton(page, 'Close')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(viewerButton(page, 'Close')).toBeFocused();
  await page.keyboard.press('Enter');
  await expectClosed(page);
});

test('double-tapping an illustration opens it without the controls', async ({ page }) => {
  await openBook(page);
  const plate = await boxInBook(page, 'img');
  await page.mouse.dblclick(plate.x, plate.y);
  await expect(viewer(page)).toBeVisible();
  await page.waitForTimeout(700);
  await expect(viewerButton(page, 'Close')).toBeHidden();
});

const SVG_ATTRIBUTES =
  'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ' +
  'width="240" height="160" viewBox="0 0 96 64"';

for (const attribute of ['xlink:href', 'href']) {
  test(`opens images inside of SVG with ${attribute}`, async ({ page }) => {
    await openBook(page, {
      firstChapterExtra: `<svg ${SVG_ATTRIBUTES}><image width="96" height="64" ${attribute}="../images/photo%2002.jpg"/></svg>`,
    });
    await openImage(page, 'image');
    await page.mouse.click(CENTER.x, CENTER.y);
    await expect(viewer(page).getByText('96 × 64 · JPEG · 441 B')).toBeVisible();
    const downloading = page.waitForEvent('download');
    await viewerButton(page, 'Lossless Export').click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(PHOTO.name);
    expect(sha256Of(await readFile(await download.path()))).toBe(PHOTO.sha256);
  });
}

test('leaves links, small images and text selection alone', async ({ page }) => {
  await openBook(page, {
    firstChapterExtra:
      `<p id="gaiji" style="text-align: center">A rare <img src="../images/${PLATE.name}" alt="" style="width: 1em"/> sign</p>` +
      `<p><a href="chapter-2.xhtml"><img src="../images/${PLATE.name}" alt="" style="width: 80px"/></a></p>` +
      `<p><img id="plate" src="../images/${PLATE.name}" alt="" style="width: 80px"/></p>`,
  });
  const first = await readerPosition(page);

  // Like the text around it, a small image is part of the page.
  const small = await boxInBook(page, '#gaiji img');
  await page.mouse.click(small.x, small.y);
  await expect(readerControls(page)).toBeVisible();
  await page.mouse.click(small.x, small.y);
  await expect(readerControls(page)).toBeHidden();
  await expect(viewer(page)).toHaveCount(0);
  expect(await readerPosition(page)).toEqual(first);

  const selection = () => chapterFrame(page).evaluate(() => getSelection()?.toString() ?? '');
  const plate = await boxInBook(page, '#plate');
  // Selecting text up to an image does not open it.
  const line = await positionInBook(page, '[1.1]');
  await dragMouse(page, [line.x, line.y], [plate.x, plate.y]);
  expect(await selection()).not.toBe('');
  await expect(viewer(page)).toHaveCount(0);
  // Below the menu for the selected text.
  const text = await positionInBook(page, '[1.3]');
  await page.mouse.click(text.x, text.y);
  expect(await selection()).toBe('');
  // Neither does the tap that removes a selection. Only the next one does.
  await dragMouse(page, [line.x - 40, line.y], [line.x + 40, line.y]);
  expect(await selection()).not.toBe('');
  await page.mouse.click(plate.x, plate.y);
  expect(await selection()).toBe('');
  await expect(viewer(page)).toHaveCount(0);
  await openImage(page, '#plate');
  await page.keyboard.press('Escape');
  await expectClosed(page);
  await expect(readerControls(page)).toBeHidden();

  const linked = await boxInBook(page, 'a img');
  await page.mouse.click(linked.x, linked.y);
  await expect.poll(async () => (await visibleParagraphs(page))[0]).toBe('[2.1]');
  await expect(viewer(page)).toHaveCount(0);
});

test('opens a linked illustration by pinching it', async ({ page }) => {
  await openBook(page, {
    firstChapterExtra: `<p><a href="chapter-2.xhtml"><img src="../images/${PLATE.name}" alt="" style="width: 150px"/></a></p>`,
  });
  const before = await readerPosition(page);
  await touch(page, pinch(await boxInBook(page, 'a img'), 40, 140));
  await expect(viewer(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expectClosed(page);
  expect(await readerPosition(page)).toEqual(before);
});

test('taps turn the pages of picture books, and pinching enlarges them', async ({ page }) => {
  await openBook(page, {
    fixedPages: true,
    paragraphsPerChapter: 1,
    firstChapterExtra: `<img src="../images/${PLATE.name}" alt="" style="display: block; margin: auto; width: 300px"/>`,
  });
  const plate = await boxInBook(page, 'img');
  await page.mouse.click(plate.x, plate.y);
  await expect(readerControls(page)).toBeVisible();
  await expect(viewer(page)).toHaveCount(0);
  await page.mouse.click(plate.x, plate.y);
  await expect(readerControls(page)).toBeHidden();

  await touch(page, pinch(plate, 40, 160));
  await expect(viewer(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expectClosed(page);
  await tapPage(page, 0.9);
  await expect.poll(async () => (await visibleParagraphs(page))[0]).toBe('[2.1]');
});

test('says when an image is damaged', async ({ page, problems }) => {
  await openBook(page, {
    images: { 'broken.png': PLATE.bytes.subarray(0, 40) },
    firstChapterExtra:
      '<img src="../images/broken.png" alt="" style="width: 200px; height: 200px"/>',
  });
  const broken = await boxInBook(page, 'img');
  await page.mouse.click(broken.x, broken.y);
  await expect(page.getByRole('status')).toHaveText('Couldn’t open the image.');
  await expect(viewer(page)).toHaveCount(0);
  await expect(readerControls(page)).toBeHidden();
  // The reason is logged for bug reports.
  expect(problems.splice(0)).toEqual([expect.stringContaining('Could not open the image')]);
});

async function doubleTap(page: Page, point: Finger): Promise<void> {
  await touch(page, [[point]]);
  await page.waitForTimeout(60);
  await touch(page, [[point]]);
}

/** Red, green and blue of the pixels in the middle of all four edges. */
async function colorsAtTheEdges(page: Page): Promise<string[]> {
  const screenshot = (await page.screenshot()).toString('base64');
  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const { width, height } = image;
    const context = new OffscreenCanvas(width, height).getContext('2d', {
      willReadFrequently: true,
    });
    context?.drawImage(image, 0, 0);
    return [
      [width / 2, 2],
      [width / 2, height - 3],
      [2, 30],
      [width - 3, height - 30],
    ].map(([x = 0, y = 0]) => {
      const pixel = context?.getImageData(Math.floor(x), Math.floor(y), 1, 1).data ?? [];
      return [...pixel].slice(0, 3).join();
    });
  }, screenshot);
}
