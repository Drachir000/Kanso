import type { Page } from '@playwright/test';
import { VERTICAL_BOOK } from '../fixtures/synthetic-epub';
import {
  createSyntheticTtf,
  createSyntheticWoff2,
  FONT_ADVANCE_EM,
} from '../fixtures/synthetic-font';
import {
  chapterFrame,
  chapterStyle,
  epubFile,
  importBooks,
  openFromLibrary,
  readerPosition,
  tapPage,
  waitForPage,
  type UploadFile,
} from './book-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

test.use({ trace: BOOK_TRACE, viewport: { width: 412, height: 915 }, hasTouch: true });

const ENGLISH = 'The Quiet Harbour';
type Tab = 'Theme' | 'Typography' | 'Layout' | 'Reading Mode';

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Reading settings' });
const slider = (page: Page, name: string) => sheet(page).getByRole('slider', { name });

async function openSheet(page: Page, tab: Tab): Promise<void> {
  const button = page.getByRole('button', { name: 'Reading settings' });
  if (!(await button.isVisible())) await tapPage(page, 0.5);
  await button.click();
  await showTab(page, tab);
}

const showTab = (page: Page, name: Tab) => sheet(page).getByRole('tab', { name }).click();

async function expectClosed(page: Page): Promise<void> {
  await expect(sheet(page)).toHaveCount(0);
  // The browser goes back in its history a moment later. A reload before that would interrupt it.
  const panel = () => page.evaluate(() => (history.state as { panel?: unknown } | null)?.panel);
  await expect.poll(panel).toBeUndefined();
}

async function closeSheet(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expectClosed(page);
}

/** Opens a book in the middle of its first chapters, where a lost position would be noticed. */
async function openInTheMiddle(page: Page): Promise<void> {
  await page.goto('/');
  await importBooks(page, epubFile('book.epub', { paragraphsPerChapter: 20 }));
  await openFromLibrary(page, ENGLISH);
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(350);
  }
}

/** Computed styles of a paragraph in the middle of the open chapter. */
const paragraphStyle = (page: Page) =>
  chapterFrame(page).evaluate(() => {
    const read = (element: Element) => {
      const style = getComputedStyle(element);
      const { fontSize, fontWeight, lineHeight, letterSpacing, textAlign, hyphens } = style;
      const { marginBlockStart, fontFamily, color, backgroundColor } = style;
      return {
        ...{ fontSize, fontWeight, lineHeight, letterSpacing, textAlign, hyphens },
        ...{ marginBlockStart, fontFamily, color, backgroundColor },
      };
    };
    const paragraph = document.querySelectorAll('p')[3] ?? document.body;
    return { ...read(paragraph), body: read(document.body), side: document.body.style.padding };
  });

/** Space around the pages and beside the text, as chosen with the sliders. */
const margins = async (page: Page) => {
  const [top, , bottom] = await page
    .locator('foliate-view')
    .evaluate((view) => getComputedStyle(view).padding.split(' '));
  const side = await chapterFrame(page).evaluate(() => getComputedStyle(document.body).paddingLeft);
  return { top, bottom, side };
};

const bookColors = async (page: Page) => {
  const { body } = await paragraphStyle(page);
  return [body.backgroundColor, body.color];
};

test('changes the theme of the open book without moving the text', async ({ page }) => {
  await openInTheMiddle(page);
  const before = await readerPosition(page);
  await openSheet(page, 'Theme');
  for (const [name, background, text] of [
    ['Warm Sepia', 'rgb(241, 228, 203)', 'rgb(68, 51, 31)'],
    ['Dark Gray', 'rgb(29, 30, 32)', 'rgb(220, 218, 213)'],
    ['OLED Black', 'rgb(0, 0, 0)', 'rgb(210, 207, 201)'],
    ['Paper Light', 'rgb(250, 248, 244)', 'rgb(33, 31, 27)'],
  ] as const) {
    await sheet(page).getByText(name).click();
    await expect.poll(() => bookColors(page)).toEqual([background, text]);
    // The app around the book follows.
    await expect(page.locator('html')).toHaveCSS('background-color', background);
    expect(await readerPosition(page)).toEqual(before);
  }
  await expect(sheet(page).getByLabel('Background', { exact: true })).toHaveCount(0);
});

test('edits a custom theme live, which the whole app then uses', async ({ page }) => {
  await openInTheMiddle(page);
  const before = await readerPosition(page);
  await openSheet(page, 'Theme');
  await sheet(page).getByText('Custom', { exact: true }).click();
  const hex = (name: string) => sheet(page).getByLabel(`${name} hex code`);

  await hex('Background').fill('#102a43');
  await expect.poll(() => bookColors(page)).toEqual(['rgb(16, 42, 67)', 'rgb(31, 42, 32)']);
  await hex('Text').fill('F0E');
  await expect.poll(() => bookColors(page)).toEqual(['rgb(16, 42, 67)', 'rgb(255, 0, 238)']);
  // The palette of the system and the text field show the same colour.
  await sheet(page).getByLabel('Text', { exact: true }).fill('#f0e4d0');
  await expect(hex('Text')).toHaveValue('#f0e4d0');
  await expect.poll(() => bookColors(page)).toEqual(['rgb(16, 42, 67)', 'rgb(240, 228, 208)']);
  await hex('Links').fill('#9fd3ff');
  await hex('Highlight').fill('#7a5c00');

  // Half of a colour changes nothing, and is replaced by the real one afterwards.
  await hex('Text').fill('#12');
  await expect(hex('Text')).toHaveAttribute('aria-invalid', 'true');
  await hex('Links').focus();
  await expect(hex('Text')).toHaveValue('#f0e4d0');
  expect(await readerPosition(page)).toEqual(before);

  await closeSheet(page);
  await page.waitForTimeout(400);
  await page.reload();
  await waitForPage(page);
  expect(await bookColors(page)).toEqual(['rgb(16, 42, 67)', 'rgb(240, 228, 208)']);
  expect(await readerPosition(page)).toEqual(before);

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(16, 42, 67)');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('radio', { name: 'Custom' })).toBeChecked();
  await expect(page.getByLabel('Links hex code')).toHaveValue('#9fd3ff');
  await expect(page.locator('html')).toHaveCSS('color', 'rgb(240, 228, 208)');
});

test('applies every slider and option at once, and keeps them and the place', async ({ page }) => {
  await openInTheMiddle(page);
  const start = await readerPosition(page);
  const original = await paragraphStyle(page);
  expect(await margins(page)).toEqual({ top: '16px', bottom: '0px', side: '28px' });

  await openSheet(page, 'Typography');
  await expect(sheet(page).getByText('Saved for Horizontal Books')).toBeVisible();
  const style = () => paragraphStyle(page);
  for (const [name, value, expected] of [
    ['Font Size', '20', { fontSize: '20px' }],
    ['Font Weight', '600', { fontWeight: '600' }],
    ['Line Height', '2', { lineHeight: '40px' }],
    ['Letter Spacing', '0.1', { letterSpacing: '2px' }],
    ['Paragraph Spacing', '1.5', { marginBlockStart: '30px' }],
  ] as const) {
    await slider(page, name).fill(value);
    await expect.poll(style).toMatchObject(expected);
  }

  await showTab(page, 'Layout');
  await slider(page, 'Top Margin').fill('60');
  await slider(page, 'Bottom Margin').fill('36');
  await slider(page, 'Side Margins').fill('48');
  await expect.poll(() => margins(page)).toEqual({ top: '60px', bottom: '36px', side: '48px' });
  await sheet(page).getByText('Justified').click();
  await expect.poll(async () => (await style()).body.textAlign).toBe('justify');
  await sheet(page).getByText('Hyphenation').click();
  await expect(sheet(page).getByRole('switch', { name: 'Hyphenation' })).toBeChecked();
  await expect.poll(async () => (await style()).hyphens).toBe('auto');
  await sheet(page).getByText('Left', { exact: true }).click();
  await expect.poll(async () => (await style()).body.textAlign).toBe('start');

  // The same after a reload, at the same place.
  await closeSheet(page);
  const changed = await readerPosition(page);
  const styled = await style();
  await page.reload();
  await waitForPage(page);
  expect(await style()).toEqual(styled);
  expect(await margins(page)).toEqual({ top: '60px', bottom: '36px', side: '48px' });
  expect(await readerPosition(page)).toEqual(changed);

  // Resetting brings back the look of the book, and the exact page from the beginning.
  await openSheet(page, 'Typography');
  await sheet(page).getByRole('button', { name: 'Reset Line Height' }).click();
  await expect(slider(page, 'Line Height')).toHaveAttribute('aria-valuetext', 'Publisher');
  await showTab(page, 'Layout');
  await sheet(page).getByRole('button', { name: 'Reset Profile Defaults' }).click();
  await expect.poll(style).toEqual(original);
  await closeSheet(page);
  expect(await readerPosition(page)).toEqual(start);
});

test('never saves a position while a slider is dragged', async ({ page }) => {
  await openInTheMiddle(page);
  const before = await readerPosition(page);
  await openSheet(page, 'Typography');
  const box = await slider(page, 'Font Size').boundingBox();
  if (!box) throw new Error('No slider');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.2, y);
  await page.mouse.down();
  for (const share of [0.9, 0.05, 0.6, 1, 0, 0.5, 0.8]) {
    await page.mouse.move(box.x + box.width * share, y, { steps: 12 });
  }
  await page.mouse.up();
  const large = async () => parseFloat((await paragraphStyle(page)).fontSize);
  await expect.poll(large).toBeGreaterThan(30);
  // Longer than the delay for saving.
  await page.waitForTimeout(700);
  await slider(page, 'Font Size').fill('16');
  await closeSheet(page);
  expect(await readerPosition(page)).toEqual(before);
  await page.waitForTimeout(400);
  await page.reload();
  await waitForPage(page);
  expect(await readerPosition(page)).toEqual(before);
});

/** Width of the first character of a paragraph, in em, and the fonts that are ready to use. */
const shownFont = (page: Page) =>
  chapterFrame(page).evaluate(() => {
    const paragraph = document.querySelector('p');
    const text = paragraph?.firstChild;
    if (!text) throw new Error('No text');
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 1);
    const { fontSize, fontFamily } = getComputedStyle(paragraph);
    return {
      widthInEm: range.getBoundingClientRect().width / parseFloat(fontSize),
      family: fontFamily.split(',')[0]?.replace(/["']/g, ''),
      loaded: [...document.fonts]
        .filter(({ status }) => status === 'loaded')
        .map(({ family }) => family.replace(/["']/g, '')),
    };
  });

async function pickFont(page: Page, name: string, bytes: Uint8Array): Promise<void> {
  const file: UploadFile = { name, mimeType: 'font/ttf', buffer: Buffer.from(bytes) };
  const chooser = page.waitForEvent('filechooser');
  await sheet(page)
    .getByRole('button', { name: /^Import Font/ })
    .click();
  await (await chooser).setFiles(file);
}

test('imports, uses and deletes a font', async ({ page, problems }) => {
  await openInTheMiddle(page);
  const before = await readerPosition(page);
  await openSheet(page, 'Typography');
  await pickFont(page, 'Fake.ttf', new TextEncoder().encode('This is not a font'));
  await expect(sheet(page).getByRole('alert')).toContainText('can’t be used as a font');
  // Looks like a font, but the browser refuses it.
  const damaged = createSyntheticTtf().map((byte, index) => (index > 200 ? 0xff : byte));
  await pickFont(page, 'Damaged.ttf', damaged);
  await expect(sheet(page).getByRole('alert')).toContainText('can’t be used as a font');
  // Chromium itself says why. Nothing else may have gone wrong.
  await expect.poll(() => problems.length).toBe(1);
  expect(problems.splice(0)).toEqual([expect.stringContaining('OTS parsing error')]);
  await expect(sheet(page).getByRole('list', { name: 'Imported fonts' })).toHaveCount(0);

  await pickFont(page, 'Wide-Boxes.ttf', createSyntheticTtf());
  await expect(sheet(page).getByRole('status')).toHaveText('Added “Wide Boxes”.');
  await pickFont(page, 'Other.woff2', createSyntheticWoff2({ family: 'Other' }));
  await expect(sheet(page).getByRole('radio', { name: 'Other' })).toBeAttached();
  expect((await shownFont(page)).widthInEm).toBeLessThan(1);

  await sheet(page).getByText('Wide Boxes', { exact: true }).click();
  const isShown = async () => {
    const { widthInEm, family = '', loaded } = await shownFont(page);
    return widthInEm === FONT_ADVANCE_EM && loaded.includes(family) && family;
  };
  await expect.poll(isShown).toMatch(/^kanso-font-[\da-f]+$/);
  // The preview in the app itself uses the font as well.
  const preview = sheet(page).getByText('Wide Boxes', { exact: true });
  expect((await preview.boundingBox())?.width).toBe(10 * FONT_ADVANCE_EM * 16);

  await closeSheet(page);
  const changed = await readerPosition(page);
  await page.reload();
  await waitForPage(page);
  await expect.poll(isShown).toMatch(/^kanso-font-[\da-f]+$/);
  expect(await readerPosition(page)).toEqual(changed);

  await openSheet(page, 'Typography');
  await sheet(page).getByRole('button', { name: 'Delete Wide Boxes' }).click();
  await expect(sheet(page).getByRole('radio', { name: 'Wide Boxes' })).toHaveCount(0);
  await expect(sheet(page).getByRole('radio', { name: 'Publisher' })).toBeChecked();
  await expect.poll(async () => (await shownFont(page)).widthInEm).toBeLessThan(1);
  await closeSheet(page);
  expect(await readerPosition(page)).toEqual(before);

  // The other font is still there, and its file is the only one.
  const storedFonts = () =>
    page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const folder = await (await root.getDirectoryHandle('app-files')).getDirectoryHandle('fonts');
      const names: string[] = [];
      for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) {
        names.push(name);
      }
      return names;
    });
  expect(await storedFonts()).toEqual([expect.stringMatching(/\.woff2$/)]);
  await page.reload();
  await waitForPage(page);
  await openSheet(page, 'Typography');
  await expect(sheet(page).getByRole('radio', { name: 'Other' })).toBeAttached();
  await expect(sheet(page).getByRole('radio', { name: 'Wide Boxes' })).toHaveCount(0);
});

test('brings its own fonts along', async ({ page }) => {
  await openInTheMiddle(page);
  await openSheet(page, 'Typography');
  for (const [name, family] of [
    ['Literata', 'Literata Variable'],
    ['Source Serif', 'Source Serif 4 Variable'],
    ['Atkinson Hyperlegible', 'Atkinson Hyperlegible Next Variable'],
  ] as const) {
    await sheet(page).getByText(name, { exact: true }).click();
    await expect
      .poll(async () => {
        const font = await shownFont(page);
        return font.family === family && font.loaded.includes(family);
      })
      .toBe(true);
  }
  // Japanese comes from the fonts of the system.
  await sheet(page).getByText('Gothic ゴシック').click();
  await expect.poll(async () => (await shownFont(page)).family).toBe('Noto Sans CJK JP');
});

test('keeps horizontal and vertical books apart', async ({ page }) => {
  await page.goto('/');
  await importBooks(page, epubFile('book.epub'), epubFile('vertical.epub', VERTICAL_BOOK));
  const fontSize = async () => (await paragraphStyle(page)).fontSize;

  await openFromLibrary(page, ENGLISH);
  await openSheet(page, 'Typography');
  await slider(page, 'Font Size').fill('26');
  await expect.poll(fontSize).toBe('26px');
  await closeSheet(page);
  await page.waitForTimeout(400);
  await page.goBack();

  await openFromLibrary(page, VERTICAL_BOOK.title);
  expect(await fontSize()).toBe('18px');
  await openSheet(page, 'Typography');
  await expect(sheet(page).getByText('Saved for Vertical Japanese')).toBeVisible();
  await slider(page, 'Font Size').fill('22');
  await slider(page, 'Line Height').fill('2.2');
  await showTab(page, 'Layout');
  await slider(page, 'Side Margins').fill('40');
  await expect.poll(fontSize).toBe('22px');
  // Around the vertical pages, not at the start and end of their lines.
  const padding = () =>
    page.locator('foliate-view').evaluate((view) => getComputedStyle(view).padding);
  await expect.poll(padding).toBe('24px 40px 16px');

  // The preset stays with the book while scrolling shows it in horizontal lines.
  await showTab(page, 'Reading Mode');
  await sheet(page).getByText('Continuous Scroll').click();
  await expect.poll(async () => (await chapterStyle(page))?.writingMode).toBe('horizontal-tb');
  await expect.poll(() => margins(page)).toEqual({ top: '24px', bottom: '16px', side: '40px' });
  expect(await fontSize()).toBe('22px');
  await closeSheet(page);
  await page.waitForTimeout(400);
  await page.goBack();

  await openFromLibrary(page, ENGLISH);
  expect(await fontSize()).toBe('26px');
  expect(await margins(page)).toEqual({ top: '16px', bottom: '0px', side: '28px' });
  await openSheet(page, 'Typography');
  await expect(slider(page, 'Line Height')).toHaveAttribute('aria-valuetext', 'Publisher');
});

test('opens as a sheet that leaves the text visible, and closes like expected', async ({
  page,
}) => {
  await openInTheMiddle(page);
  const before = await readerPosition(page);
  const back = page.getByRole('button', { name: 'Back to library' });

  for (const close of [
    () => page.mouse.click(200, 150),
    () => page.keyboard.press('Escape'),
    () => page.goBack(),
  ]) {
    await openSheet(page, 'Layout');
    const box = await sheet(page).boundingBox();
    expect(box?.y).toBeGreaterThan(400);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBe(915);
    // Nothing else covers the page meanwhile.
    await expect(back).toBeHidden();
    await close();
    await expectClosed(page);
    await expect(back).toBeVisible();
    await expect(page).toHaveURL(/#\/read\//);
  }
  expect(await readerPosition(page)).toEqual(before);

  // At the side of a wide window.
  await page.setViewportSize({ width: 1400, height: 800 });
  await openSheet(page, 'Theme');
  expect(await sheet(page).boundingBox()).toEqual({ x: 1016, y: 0, width: 384, height: 800 });
  // Tabs work with the keyboard.
  await page.keyboard.press('ArrowRight');
  await expect(sheet(page).getByRole('tab', { name: 'Typography' })).toBeFocused();
  await expect(slider(page, 'Font Size')).toBeVisible();
  await page.keyboard.press('End');
  await expect(sheet(page).getByText('Native Furigana')).toBeVisible();
});
