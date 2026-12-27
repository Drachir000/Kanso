import type { Page } from '@playwright/test';
import {
  chapterFrame,
  epubFile,
  importBooks,
  openFromLibrary,
  positionInBook,
  readerPosition,
  tapPage,
  visibleParagraphs,
  waitForPage,
} from './book-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

const TITLE = 'The Quiet Harbour';

test.use({ trace: BOOK_TRACE, viewport: { width: 412, height: 915 }, hasTouch: true });

async function openBook(page: Page, options?: Parameters<typeof epubFile>[1]): Promise<void> {
  await page.goto('/');
  await importBooks(page, epubFile('harbour.epub', options));
  await openFromLibrary(page, TITLE);
}

const controls = (page: Page) => page.getByRole('button', { name: 'Back to library' });

async function jumpTo(page: Page, chapter: string): Promise<void> {
  await tapPage(page, 0.5);
  await page.getByRole('button', { name: 'Table of contents' }).click();
  await page.getByRole('dialog').getByRole('button', { name: chapter, exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('resumes at exactly the same page after a reload', async ({ page }) => {
  await openBook(page);
  expect((await visibleParagraphs(page))[0]).toBe('[1.1]');
  await expect(controls(page)).toBeHidden();
  const start = await readerPosition(page);

  await jumpTo(page, 'Chapter 3');
  await expect.poll(async () => (await visibleParagraphs(page))[0]).toBe('[3.1]');
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await visibleParagraphs(page))[0]).not.toBe('[3.1]');
  const left = await readerPosition(page);
  expect(left.paragraphs[0]).toMatch(/^\[3\./);
  expect(left.percent).not.toBe(start.percent);

  // Reload inside the book.
  await page.reload();
  await waitForPage(page);
  expect(await readerPosition(page)).toEqual(left);

  // Start again from the library.
  await page.goto('/#/');
  await page.reload();
  const recent = page.getByRole('region', { name: 'Continue Reading' }).getByRole('listitem');
  await expect(recent).toContainText(left.percent ?? '-');
  await recent.getByRole('button').click();
  await waitForPage(page);
  expect(await readerPosition(page)).toEqual(left);
});

test('keeps the position when the book is closed right after a page turn', async ({ page }) => {
  await openBook(page);
  await jumpTo(page, 'Chapter 2');
  await expect.poll(async () => (await visibleParagraphs(page))[0]).toBe('[2.1]');
  // Faster than the delayed save.
  await page.goBack();
  await openFromLibrary(page, TITLE);
  expect((await readerPosition(page)).paragraphs[0]).toBe('[2.1]');
});

test('opening and closing a book does not change its progress', async ({ page }) => {
  await openBook(page);
  await readerPosition(page);
  await page.goBack();
  const recent = page.getByRole('region', { name: 'Continue Reading' });
  await expect(recent).toContainText('0%');
});

test('shows controls on a centre tap without moving the text', async ({ page }) => {
  await openBook(page);
  const before = await readerPosition(page);

  await tapPage(page, 0.5);
  await expect(controls(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
  await expect(page.getByText('Chapter 1', { exact: true })).toBeVisible();
  expect(await readerPosition(page)).toEqual(before);

  await tapPage(page, 0.5);
  await expect(controls(page)).toBeHidden();
  expect(await readerPosition(page)).toEqual(before);

  await tapPage(page, 0.5);
  await controls(page).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
});

test('turns pages by tap, arrow key and swipe', async ({ page }) => {
  await openBook(page);
  const first = await readerPosition(page);
  const expectPage = async (paragraph: string | undefined) =>
    expect((await readerPosition(page)).paragraphs[0]).toBe(paragraph);

  await tapPage(page, 0.9);
  const second = await readerPosition(page);
  expect(second.paragraphs[0]).not.toBe(first.paragraphs[0]);
  await tapPage(page, 0.1);
  await expectPage(first.paragraphs[0]);

  // The margin below the text belongs to the page, too.
  await tapPage(page, 0.9, 0.99);
  await expectPage(second.paragraphs[0]);

  // Keys go to the book after a click on it, and otherwise to the app.
  await tapPage(page, 0.1);
  await expectPage(first.paragraphs[0]);
  const bookHasFocus = () => chapterFrame(page).evaluate(() => document.hasFocus());
  expect(await bookHasFocus()).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expectPage(second.paragraphs[0]);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  expect(await bookHasFocus()).toBe(false);
  await page.keyboard.press('ArrowLeft');
  await expectPage(first.paragraphs[0]);
  await page.keyboard.press('ArrowRight');
  await expectPage(second.paragraphs[0]);

  await swipe(page, 330, 80);
  const third = await readerPosition(page);
  expect(third.paragraphs[0]).not.toBe(second.paragraphs[0]);
  await swipe(page, 80, 330);
  await expectPage(second.paragraphs[0]);
  await expect(controls(page)).toBeHidden();
});

test('leaves links and text selection alone', async ({ page }) => {
  await openBook(page, {
    firstChapterExtra: '<p><a href="chapter-2.xhtml">Continue in the second chapter</a></p>',
  });
  const before = await readerPosition(page);
  const selectedText = () => chapterFrame(page).evaluate(() => getSelection()?.toString() ?? '');

  // Select by dragging along a line, within the zone that turns the page.
  const { y } = await positionInBook(page, '[1.4]');
  await dragMouse(page, [300, y], [360, y]);
  expect(await selectedText()).not.toBe('');
  expect(await readerPosition(page)).toEqual(before);
  // This tap only removes the selection.
  await tapPage(page, 0.9);
  expect(await selectedText()).toBe('');
  expect(await readerPosition(page)).toEqual(before);

  const link = await positionInBook(page, 'Continue in the second chapter');
  await page.mouse.click(link.x, link.y);
  await expect.poll(async () => (await visibleParagraphs(page))[0]).toBe('[2.1]');
  await expect(controls(page)).toBeHidden();
});

test('marks the current chapter in the nested table of contents', async ({ page }) => {
  await openBook(page);
  await jumpTo(page, 'The Letter');
  await expect.poll(() => visibleParagraphs(page)).toContain('[1.20]');

  await tapPage(page, 0.5);
  await page.getByRole('button', { name: 'Table of contents' }).click();
  const current = page.getByRole('dialog').locator('[aria-current]');
  await expect(current).toHaveText('The Letter');
  // A heading without its own page is shown, but cannot be opened.
  await expect(page.getByRole('dialog').getByText('Part Two')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Part Two' })).toHaveCount(0);

  // Back closes the drawer first and leaves the book only after that.
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/read\//);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
});

test('jumps with the slider once it is released', async ({ page }) => {
  await openBook(page);
  await tapPage(page, 0.5);
  const slider = page.getByRole('slider', { name: 'Position in the book' });
  const box = await slider.boundingBox();
  if (!box) throw new Error('The slider is not visible');
  const y = box.y + box.height / 2;

  const before = await visibleParagraphs(page);
  await page.mouse.move(box.x + box.width * 0.05, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, y, { steps: 5 });
  await expect(slider).toHaveAttribute('aria-valuetext', /^(69|70|71)%$/);
  expect(await visibleParagraphs(page)).toEqual(before);
  await page.mouse.up();

  await expect.poll(async () => (await visibleParagraphs(page))[0]).toMatch(/^\[4\./);
  await expect(page.getByText('Chapter 4', { exact: true })).toBeVisible();
});

test('marks a book as finished at its last page', async ({ page }) => {
  await openBook(page, { chapters: 2, paragraphsPerChapter: 2 });
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await readerPosition(page)).percent).toBe('100%');
  await page.goBack();
  await expect(page.getByText('Finished')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Continue Reading' })).toHaveCount(0);
});

test('uses the colours of the theme inside the book', async ({ page }) => {
  await page.goto('/#/settings');
  await page.getByText('OLED Black').click();
  await openBook(page);
  const colors = () =>
    chapterFrame(page).evaluate(() => {
      const { color, backgroundColor } = getComputedStyle(document.body);
      return [color, backgroundColor];
    });
  const oled = ['rgb(210, 207, 201)', 'rgb(0, 0, 0)'];
  expect(await colors()).toEqual(oled);
  // Also when the app starts inside the book, before the library was ever shown.
  await page.reload();
  await waitForPage(page);
  expect(await colors()).toEqual(oled);
});

test('explains when a book does not exist', async ({ page }) => {
  await page.goto('/#/read/unknown');
  await expect(
    page.getByRole('heading', { name: 'This book isn’t in your library' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
});

test('can be used with the keyboard alone', async ({ page }) => {
  await openBook(page);
  await page.getByRole('button', { name: 'Show controls' }).focus();
  await page.keyboard.press('Enter');
  await expect(controls(page)).toBeVisible();
  await page.getByRole('button', { name: 'Table of contents' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

/** A real touch gesture, which Playwright has no direct method for. */
async function swipe(page: Page, fromX: number, toX: number): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: x === undefined ? [] : [{ x, y: 450 }],
    });
  await touch('touchStart', fromX);
  for (let step = 1; step <= 8; step++) {
    await touch('touchMove', fromX + ((toX - fromX) * step) / 8);
    await page.waitForTimeout(16);
  }
  await touch('touchEnd');
  await client.detach();
}

/**
 * Playwright's own mouse waits for a script that it injects into every frame during a drag. The
 * sandbox around book pages blocks that script, so this sends the events directly.
 */
async function dragMouse(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const send = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number, y: number) =>
    client.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
  await send('mousePressed', ...from);
  for (let step = 1; step <= 5; step++) {
    const along = (axis: 0 | 1) => from[axis] + ((to[axis] - from[axis]) * step) / 5;
    await send('mouseMoved', along(0), along(1));
    // The browser updates the selection once per frame.
    await page.waitForTimeout(30);
  }
  await send('mouseReleased', ...to);
  await client.detach();
}
