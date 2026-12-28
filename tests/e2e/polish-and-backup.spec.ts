import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { PLATE } from '../fixtures/images';
import {
  epub3Series,
  ILLUSTRATED_BOOK,
  VERTICAL_BOOK,
  type SyntheticEpubOptions,
} from '../fixtures/synthetic-epub';
import {
  allBooks,
  boxInBook,
  chapterFrame,
  dragMouse,
  epubFile,
  importBooks,
  openFromLibrary,
  runSql,
  selectInBook,
  tapPage,
  visibleParagraphs,
  waitForPage,
} from './book-helpers';
import {
  expectPages,
  openComicFromLibrary,
  PHONE,
  readerComic,
  viewer as comicViewer,
} from './comic-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';
import { drag, touch, type Finger } from './touch-helpers';

/*
 * What makes long hours of reading more comfortable: dimmed images, tap zones, the brightness
 * gesture, the clock and the statistics. Then backups. Also runs on the production bundle.
 */
test.use({ trace: BOOK_TRACE, viewport: PHONE, hasTouch: true });

const TITLE = 'The Quiet Harbour';
const DIMMED = 'brightness(0.85)';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });
const sheet = (page: Page) => dialog(page, 'Reading settings');
const toast = (page: Page) => page.getByRole('status');
const firstParagraph = async (page: Page) => (await visibleParagraphs(page))[0];

async function expectNoPanel(page: Page): Promise<void> {
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The browser goes back in its history a moment later.
  const panel = () => page.evaluate(() => (history.state as { panel?: unknown } | null)?.panel);
  await expect.poll(panel).toBeUndefined();
}

async function openSettings(page: Page): Promise<void> {
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
}

async function openLibrary(page: Page): Promise<void> {
  await page.goto('/#/');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
}

async function openBook(page: Page, options?: SyntheticEpubOptions): Promise<void> {
  await openLibrary(page);
  await importBooks(page, epubFile('book.epub', options));
  await openFromLibrary(page, options?.title ?? TITLE);
}

/** While a book is open. */
async function openSheet(page: Page, tab: 'Theme' | 'Controls'): Promise<void> {
  const settings = button(page, 'Reading settings');
  if (!(await settings.isVisible())) await tapPage(page, 0.5);
  await settings.click();
  await sheet(page).getByRole('tab', { name: tab }).click();
}

/** Closes the settings and hides the controls again. */
async function closeSheet(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expectNoPanel(page);
  await tapPage(page, 0.5);
  await expect(button(page, 'Back to library')).toBeHidden();
}

async function chooseTheme(page: Page, name: string): Promise<void> {
  await openSheet(page, 'Theme');
  await sheet(page).getByText(name, { exact: true }).click();
  await closeSheet(page);
}

test.describe('images in dark themes', () => {
  const inBook = (page: Page) =>
    chapterFrame(page).evaluate(() => {
      const image = document.querySelector('img');
      return image && getComputedStyle(image).filter;
    });
  const inComic = (page: Page) =>
    comicViewer(page)
      .locator('[data-page="0"] img')
      .evaluate((image) => getComputedStyle(image).filter);

  /** Neither the image nor anything around it is dimmed, and nothing lies on top of it. */
  async function expectUndimmedInFullScreen(page: Page): Promise<void> {
    const image = dialog(page, 'Image viewer').locator('img');
    await expect(image).toBeVisible();
    expect(
      await image.evaluate((element) => {
        const filters: string[] = [];
        for (let node: Element | null = element; node; node = node.parentElement) {
          filters.push(getComputedStyle(node).filter);
        }
        return [...new Set(filters)];
      }),
    ).toEqual(['none']);
    await expect(page.locator('[data-screen-shade]')).toHaveCount(0);
    // Taps do not count right after it has appeared.
    await page.waitForTimeout(350);
    await page.keyboard.press('Escape');
    await expectNoPanel(page);
  }

  test('are dimmed in books, but never in full screen or in light themes', async ({ page }) => {
    await openBook(page, ILLUSTRATED_BOOK);
    expect(await inBook(page)).toBe('none');
    const before = await visibleParagraphs(page);
    for (const theme of ['OLED Black', 'Dark Gray']) {
      await chooseTheme(page, theme);
      await expect.poll(() => inBook(page)).toBe(DIMMED);
    }
    expect(await visibleParagraphs(page)).toEqual(before);

    const { x, y } = await boxInBook(page, 'img');
    await page.mouse.click(x, y);
    await expectUndimmedInFullScreen(page);

    for (const theme of ['Paper Light', 'Warm Sepia']) {
      await chooseTheme(page, theme);
      await expect.poll(() => inBook(page)).toBe('none');
    }

    // How much, and whether at all, is up to the reader.
    await chooseTheme(page, 'OLED Black');
    await openSheet(page, 'Theme');
    await sheet(page).getByRole('slider', { name: 'Image Brightness' }).fill('0.7');
    await expect.poll(() => inBook(page)).toBe('brightness(0.7)');
    await sheet(page).getByText('Dim images in dark themes').click();
    await expect.poll(() => inBook(page)).toBe('none');
    await expect(sheet(page).getByRole('slider', { name: 'Image Brightness' })).toHaveCount(0);
    await closeSheet(page);
    await page.reload();
    await waitForPage(page);
    expect(await inBook(page)).toBe('none');
  });

  test('are dimmed in comics in the same way', async ({ page }) => {
    await openSettings(page);
    await page.getByText('OLED Black', { exact: true }).click();
    await openLibrary(page);
    await importBooks(page, readerComic('Tide'));
    await openComicFromLibrary(page, 'Tide');
    await expectPages(page, [0]);
    expect(await inComic(page)).toBe(DIMMED);

    await page.mouse.dblclick(PHONE.width / 2, PHONE.height / 2);
    await expectUndimmedInFullScreen(page);

    await chooseTheme(page, 'Paper Light');
    expect(await inComic(page)).toBe('none');
  });

  test('are dimmed in picture books, whose pages have a fixed design', async ({ page }) => {
    await openBook(page, {
      ...ILLUSTRATED_BOOK,
      fixedPages: true,
      paragraphsPerChapter: 1,
      firstChapterExtra: `<img src="../images/${PLATE.name}" alt="" style="width: 300px"/>`,
    });
    const filter = () =>
      page.locator('foliate-view').evaluate((view) => getComputedStyle(view).filter);
    expect(await filter()).toBe('none');
    await chooseTheme(page, 'OLED Black');
    await expect.poll(filter).toBe(DIMMED);
  });
});

test.describe('tap zones', () => {
  const zones = (page: Page) => page.getByRole('region', { name: 'Controls' });
  const setZone = (page: Page, zone: string, action: string) =>
    zones(page)
      .getByRole('combobox', { name: `${zone} zone` })
      .selectOption({ label: action });

  test('do what the reader chooses, and mirror in vertical books', async ({ page }) => {
    await openSettings(page);
    await expect(zones(page).getByRole('radio', { name: 'Classic' })).toBeChecked();
    await setZone(page, 'Top', 'Previous page');
    // Changing one of them starts from the layout that was active.
    await expect(zones(page).getByRole('radio', { name: 'Your Own' })).toBeChecked();
    await expect(zones(page).getByRole('combobox', { name: 'Right zone' })).toHaveValue('next');
    await setZone(page, 'Left', 'Show controls');
    await setZone(page, 'Center', 'Nothing');
    await expect(zones(page).locator('[data-tap-zones]')).toHaveText('BackMenu–NextMenu');

    await openBook(page, { paragraphsPerChapter: 20 });
    await tapPage(page, 0.9);
    await expect.poll(() => firstParagraph(page)).not.toBe('[1.1]');
    // Nothing happens in the middle, not even the controls.
    const second = await firstParagraph(page);
    await tapPage(page, 0.5);
    await page.waitForTimeout(400);
    expect(await firstParagraph(page)).toBe(second);
    await expect(button(page, 'Back to library')).toBeHidden();
    await tapPage(page, 0.5, 0.1);
    await expect.poll(() => firstParagraph(page)).toBe('[1.1]');
    await tapPage(page, 0.1);
    await expect(button(page, 'Back to library')).toBeVisible();

    // The next page comes from the left there, so the two sides change places.
    await openBook(page, VERTICAL_BOOK);
    await tapPage(page, 0.1);
    await expect.poll(() => firstParagraph(page)).not.toBe('[1.1]');
    await tapPage(page, 0.5, 0.1);
    await expect.poll(() => firstParagraph(page)).toBe('[1.1]');
    await tapPage(page, 0.9);
    await expect(button(page, 'Back to library')).toBeVisible();
  });

  test('can be changed while reading, and always leave a way to the controls', async ({ page }) => {
    await openLibrary(page);
    await importBooks(page, readerComic('Tide', { Manga: 'No' }));
    await openComicFromLibrary(page, 'Tide');
    await expectPages(page, [0]);
    await openSheet(page, 'Controls');
    const picker = (name: string) => sheet(page).getByRole('combobox', { name: `${name} zone` });
    await sheet(page).getByText('One-Handed Left', { exact: true }).click();
    await expect(picker('Left')).toHaveValue('next');
    await closeSheet(page);
    await tapPage(page, 0.1);
    await expectPages(page, [1]);
    await tapPage(page, 0.5, 0.9);
    await expectPages(page, [2]);
    await tapPage(page, 0.9);
    await expectPages(page, [1]);

    await openSheet(page, 'Controls');
    await picker('Center').selectOption('none');
    await expect(sheet(page).getByText('One zone has to show the controls')).toBeVisible();
    await expect(picker('Center')).toHaveValue('hud');
    // This would fail if the center did not show and hide them.
    await closeSheet(page);
  });
});

test.describe('the brightness gesture', () => {
  const STRIP = 48;
  const MIDDLE = PHONE.height / 2;
  const meter = (page: Page) => page.getByRole('meter', { name: 'Brightness' });
  /** 0 as long as nothing is dimmed. */
  const shade = async (page: Page) => {
    const layer = page.locator('[data-screen-shade]');
    if ((await layer.count()) === 0) return 0;
    return Number(await layer.evaluate((element) => getComputedStyle(element).opacity));
  };
  /** Keeps the finger on the screen for `during`. */
  async function dragAndHold(page: Page, from: Finger, to: Finger, during: () => Promise<void>) {
    const client = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Finger[]) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints });
    for (const [index, [finger]] of drag(from, to).entries()) {
      if (finger) await send(index === 0 ? 'touchStart' : 'touchMove', [finger]);
      await page.waitForTimeout(16);
    }
    await during();
    await send('touchEnd', []);
    await client.detach();
  }

  test('darkens the pages of a book until it is closed', async ({ page }) => {
    await openBook(page, { paragraphsPerChapter: 20 });
    expect(await shade(page)).toBe(0);
    await dragAndHold(
      page,
      { x: STRIP, y: MIDDLE - 100 },
      { x: STRIP + 10, y: MIDDLE + 200 },
      async () => {
        await expect(meter(page)).toBeVisible();
        const level = Number(await meter(page).getAttribute('aria-valuenow'));
        expect(level).toBeGreaterThan(50);
        expect(level).toBeLessThan(75);
        await expect(meter(page)).toHaveText(`${level}%`);
      },
    );
    await expect(meter(page)).toHaveCount(0);
    const darkened = await shade(page);
    expect(darkened).toBeGreaterThan(0.2);
    // It was neither a tap nor a swipe.
    expect(await firstParagraph(page)).toBe('[1.1]');
    await expect(button(page, 'Back to library')).toBeHidden();

    // The rest of the page works as before, also through the shade.
    await tapPage(page, 0.9);
    await expect.poll(() => firstParagraph(page)).not.toBe('[1.1]');
    expect(await shade(page)).toBe(darkened);
    // Going on from there, but never until nothing can be seen.
    await touch(page, drag({ x: STRIP, y: 100 }, { x: STRIP, y: 900 }));
    expect(await shade(page)).toBeGreaterThan(darkened);
    expect(await shade(page)).toBeLessThanOrEqual(0.9);
    await touch(page, drag({ x: STRIP, y: 900 }, { x: STRIP, y: 100 }));
    expect(await shade(page)).toBe(0);
    await touch(page, drag({ x: STRIP, y: MIDDLE }, { x: STRIP, y: MIDDLE + 200 }));
    expect(await shade(page)).toBeGreaterThan(0);

    await page.goBack();
    await expect(allBooks(page)).toBeVisible();
    const property = () =>
      page.evaluate(() => document.documentElement.style.getPropertyValue('--screen-dim'));
    await expect.poll(property).toBe('');
    await openFromLibrary(page, TITLE);
    expect(await shade(page)).toBe(0);
  });

  test('leaves the edge, swipes and the rest of the page alone', async ({ page }) => {
    await openBook(page, { paragraphsPerChapter: 20 });
    // Android goes back from there.
    await touch(page, drag({ x: 12, y: MIDDLE }, { x: 14, y: MIDDLE + 200 }));
    await touch(page, drag({ x: 200, y: MIDDLE }, { x: 200, y: MIDDLE + 200 }));
    expect(await shade(page)).toBe(0);
    expect(await firstParagraph(page)).toBe('[1.1]');
    await tapPage(page, 0.9);
    await expect.poll(() => firstParagraph(page)).not.toBe('[1.1]');
    await page.waitForTimeout(400);
    await touch(page, drag({ x: STRIP, y: MIDDLE }, { x: STRIP + 250, y: MIDDLE + 20 }));
    await expect.poll(() => firstParagraph(page)).toBe('[1.1]');
    expect(await shade(page)).toBe(0);

    await openSheet(page, 'Controls');
    await sheet(page).getByText('Brightness gesture').click();
    await closeSheet(page);
    await touch(page, drag({ x: STRIP, y: MIDDLE }, { x: STRIP, y: MIDDLE + 200 }));
    expect(await shade(page)).toBe(0);
  });

  test('works with the mouse beside the text, and selects inside of it', async ({ page }) => {
    await openBook(page, { paragraphsPerChapter: 20 });
    const selection = () => chapterFrame(page).evaluate(() => getSelection()?.toString() ?? '');
    await dragMouse(page, [8, MIDDLE - 100], [8, MIDDLE + 100]);
    const darkened = await shade(page);
    expect(darkened).toBeGreaterThan(0);
    expect(await selection()).toBe('');

    await dragMouse(page, [STRIP, MIDDLE - 100], [STRIP + 10, MIDDLE + 100]);
    expect(await shade(page)).toBe(darkened);
    expect(await selection()).not.toBe('');
  });

  test('works in comics, with fingers and the mouse', async ({ page }) => {
    await openLibrary(page);
    await importBooks(page, readerComic('Tide'));
    await openComicFromLibrary(page, 'Tide');
    await expectPages(page, [0]);
    await touch(page, drag({ x: STRIP, y: MIDDLE }, { x: STRIP, y: MIDDLE + 200 }));
    const darkened = await shade(page);
    expect(darkened).toBeGreaterThan(0);
    await dragMouse(page, [STRIP, MIDDLE], [STRIP, MIDDLE + 100]);
    expect(await shade(page)).toBeGreaterThan(darkened);
    await expect(meter(page)).toHaveCount(0);
    await expectPages(page, [0]);
    await expect(button(page, 'Back to library')).toBeHidden();
  });
});

test('shows a clock below the page, and how long somebody has been reading', async ({ page }) => {
  await openSettings(page);
  const stats = page.getByRole('region', { name: 'Reading Stats' });
  await expect(stats).toContainText('Time read0m');
  await expect(stats).toContainText('shows up here once you close it');

  await openBook(page, { paragraphsPerChapter: 20 });
  // Playwright's own clock would put a script into every chapter, which the sandbox blocks.
  await page.evaluate(() => {
    const realNow = Date.now.bind(Date);
    const clock = { ahead: 0 };
    Date.now = () => realNow() + clock.ahead;
    Object.assign(window, { clock });
  });
  const letTimePass = (minutes: number) =>
    page.evaluate((ahead) => {
      (window as unknown as { clock: { ahead: number } }).clock.ahead += ahead * 60_000;
      document.dispatchEvent(new Event('visibilitychange'));
    }, minutes);
  const time = () =>
    page.evaluate(() => new Date(Date.now()).toLocaleTimeString(undefined, { timeStyle: 'short' }));

  const footer = page.getByRole('contentinfo');
  await expect(footer).toHaveText(/^\d+%$/);
  await openSheet(page, 'Controls');
  await sheet(page).getByText('Clock below the page').click();
  await closeSheet(page);
  await expect(footer).toHaveText(/^\d+% · \d+:\d\d\s[AP]M$/);
  // Two minutes on each of the next pages, and then a long break.
  for (let turn = 0; turn < 4; turn += 1) {
    await letTimePass(2);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
  }
  await letTimePass(60);
  await expect(async () => expect(await footer.textContent()).toContain(await time())).toPass();
  await page.goBack();
  await expect(allBooks(page)).toBeVisible();

  await button(page, `Actions for ${TITLE}`).first().click();
  await expect(dialog(page, TITLE)).toContainText('Read for 13m');
  await page.keyboard.press('Escape');
  await expectNoPanel(page);
  await openSettings(page);
  await expect(stats).toContainText('Time read13m');
  await expect(stats).toContainText('In progress1');
  await expect(stats.getByRole('listitem')).toHaveText(new RegExp(`^${TITLE}\\d+%13m$`));
});

test.describe('around the camera and the bar for gestures', () => {
  /** Like on a phone that draws the app behind both. */
  async function setInsets(
    page: Page,
    insets: Record<'top' | 'bottom' | 'left' | 'right', number>,
  ) {
    const client = await page.context().newCDPSession(page);
    const { top, bottom, left, right } = insets;
    await client.send('Emulation.setSafeAreaInsetsOverride', {
      insets: {
        ...{ top, bottom, left, right },
        ...{ topMax: top, bottomMax: bottom, leftMax: left, rightMax: right },
      },
    });
  }
  /** Where the words of an element are, without the space around them. */
  const wordsOf = (locator: Locator) =>
    locator.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const { left, top, right, bottom } = range.getBoundingClientRect();
      return { left, top, right, bottom };
    });

  test('everything stays visible in portrait', async ({ page }) => {
    await setInsets(page, { top: 50, bottom: 24, left: 0, right: 0 });
    const end = PHONE.height - 24;
    for (const [path, heading] of [
      ['/#/', 'Library'],
      ['/#/explorer', 'Explorer'],
      ['/#/jellyfin', 'Jellyfin'],
      ['/#/settings', 'Settings'],
    ] as const) {
      await page.goto(path);
      const title = page.getByRole('heading', { name: heading, exact: true });
      expect((await wordsOf(title)).top).toBeGreaterThanOrEqual(50);
      const item = page.getByRole('navigation').getByRole('button', { name: heading });
      expect((await wordsOf(item)).bottom).toBeLessThanOrEqual(end);
    }

    await openBook(page, { paragraphsPerChapter: 20 });
    expect((await wordsOf(page.getByRole('contentinfo'))).bottom).toBeLessThanOrEqual(end);
    await tapPage(page, 0.5);
    const controls = [button(page, 'Back to library'), page.getByRole('slider')];
    for (const control of controls) {
      const box = await control.boundingBox();
      expect(box?.y).toBeGreaterThanOrEqual(50);
      expect((box?.y ?? end) + (box?.height ?? 0)).toBeLessThanOrEqual(end);
    }
  });

  test('everything stays visible with the camera on the left', async ({ page }) => {
    await page.setViewportSize({ width: PHONE.height, height: PHONE.width });
    await setInsets(page, { top: 0, bottom: 24, left: 50, right: 0 });
    await openLibrary(page);
    const navigation = page.getByRole('navigation');
    for (const name of ['Library', 'Explorer', 'Jellyfin', 'Settings']) {
      const item = navigation.getByRole('button', { name });
      expect((await wordsOf(item)).left).toBeGreaterThanOrEqual(50);
    }
    const beside = (await navigation.boundingBox())?.width ?? 0;
    const title = page.getByRole('heading', { name: 'Library' });
    expect((await wordsOf(title)).left).toBeGreaterThan(beside);

    // The strip for the brightness moves along with the camera.
    await openBook(page, { paragraphsPerChapter: 20 });
    const shade = page.locator('[data-screen-shade]');
    await touch(page, drag({ x: 70, y: 100 }, { x: 70, y: 300 }));
    await expect(shade).toHaveCount(0);
    await touch(page, drag({ x: 100, y: 100 }, { x: 100, y: 300 }));
    await expect(shade).toHaveCount(1);
  });
});

test.describe('backups', () => {
  const SECRETS = { deepl: 'deepl-secret-1234:fx', libre: 'libre-secret-1234' };
  const TOKEN = 'jellyfin-secret-1234';
  const VOLUME = { paragraphsPerChapter: 20, packageMetadata: epub3Series('Harbours', 1) };
  const backup = (page: Page) => page.getByRole('region', { name: 'Backup & Restore' });
  const restoring = (page: Page) => dialog(page, 'Restore this backup?');

  async function exportBackup(page: Page): Promise<{ name: string; json: string }> {
    const downloading = page.waitForEvent('download');
    await backup(page).getByRole('button', { name: 'Export Backup' }).click();
    const download = await downloading;
    return {
      name: download.suggestedFilename(),
      json: await readFile(await download.path(), 'utf8'),
    };
  }

  async function pickBackup(page: Page, json: string): Promise<void> {
    const chooser = page.waitForEvent('filechooser');
    await backup(page).getByRole('button', { name: 'Import & Merge Backup' }).click();
    await (
      await chooser
    ).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(json) });
  }

  /** What there is of everything that a backup contains, without ids. */
  const contents = async (page: Page) => {
    const rows = (statement: string) => runSql(page, 'query', statement);
    return {
      progress: await rows(
        'SELECT location_cfi, chapter_index, percent, updated_at FROM progress ORDER BY updated_at',
      ),
      books: await rows('SELECT title, read_status, series_index FROM books ORDER BY title'),
      bookmarks: await rows('SELECT location_cfi, label, created_at FROM bookmarks'),
      highlights: await rows('SELECT cfi_range, color, note, updated_at FROM highlights'),
      series: await rows('SELECT name FROM series'),
      glossary: await rows(
        `SELECT term, definition, title FROM series_glossary
         LEFT JOIN books ON books.id = source_book_id`,
      ),
      shelves: await rows(
        `SELECT name, title FROM shelves LEFT JOIN book_shelves ON shelf_id = shelves.id
         LEFT JOIN books ON books.id = book_id`,
      ),
      vocab: await rows('SELECT word, meaning, book_title FROM saved_vocab'),
      sessions: await rows('SELECT started_at, duration_ms FROM reading_sessions'),
    };
  };

  test('bring everything back to a book that was added again, and only once', async ({ page }) => {
    await openBook(page, VOLUME);
    await selectInBook(page, 'the kettle began to sing');
    await button(page, 'Highlight and add note').click();
    const editor = dialog(page, 'Highlight');
    await editor.getByRole('textbox', { name: 'Note' }).fill('Who is there?');
    await editor.getByRole('button', { name: 'Done' }).click();
    await expect(editor).toHaveCount(0);
    await tapPage(page, 0.9);
    await expect.poll(() => firstParagraph(page)).not.toBe('[1.1]');
    await tapPage(page, 0.5);
    await button(page, 'Add bookmark').click();
    const label = dialog(page, 'Bookmark').getByRole('textbox', { name: 'Label' });
    await label.fill('Second page');
    await label.press('Enter');
    await expectNoPanel(page);
    // Long enough to count as reading.
    await page.waitForTimeout(3000);
    const percent = await page.getByRole('contentinfo').textContent();
    await page.goBack();
    await expect(allBooks(page)).toBeVisible();

    const [book] = await runSql<{ id: string; series_id: string }>(
      page,
      'query',
      'SELECT id, series_id FROM books',
    );
    if (!book) throw new Error('There is no book');
    const execute = (statement: string, params: (string | null)[] = []) =>
      runSql(page, 'execute', statement, params);
    await execute("INSERT INTO shelves VALUES ('shelf', 'Favourites', 1, 1)");
    await execute("INSERT INTO book_shelves VALUES (?, 'shelf', 1)", [book.id]);
    await execute(
      "INSERT INTO series_glossary VALUES ('entry', ?, 'Aki', 'Keeps the lamp', ?, 0, NULL, 1)",
      [book.series_id, book.id],
    );
    await execute(
      `INSERT INTO saved_vocab VALUES ('word', '灯台', 'とうだい', '灯台', 'lighthouse', '', ?, ?, 1)`,
      [book.id, TITLE],
    );
    const translation = { deeplApiKey: SECRETS.deepl, libreTranslateApiKey: SECRETS.libre };
    await execute("INSERT INTO app_settings VALUES ('translation', ?, 1)", [
      JSON.stringify(translation),
    ]);
    await execute(
      `INSERT INTO jellyfin_servers
       VALUES ('server', 'Home', 'https://media.example', 'user', 'reader', ?, 'device', 0, NULL, 1)`,
      [TOKEN],
    );

    await openSettings(page);
    await page.getByText('Warm Sepia', { exact: true }).click();
    const { name, json } = await exportBackup(page);
    expect(name).toMatch(/^kanso-backup-\d{4}-\d\d-\d\d\.json$/);
    await expect(toast(page)).toContainText(`Saved as ${name}`);
    // It covers what is below it for a while.
    await toast(page).getByRole('button').click();
    expect(JSON.parse(json)).toMatchObject({ version: 1, settings: { theme: 'sepia' } });
    for (const secret of [TOKEN, ...Object.values(SECRETS), 'media.example']) {
      expect(json).not.toContain(secret);
    }
    expect(json).not.toContain(book.id);
    await execute('DELETE FROM jellyfin_servers');
    const original = await contents(page);
    expect(original).toMatchObject({
      progress: [{}],
      bookmarks: [{ label: 'Second page' }],
      highlights: [{ note: 'Who is there?' }],
    });

    // Another device: the same file, but nothing else is left.
    await page.getByText('Dark Gray', { exact: true }).click();
    await openLibrary(page);
    await button(page, `Actions for ${TITLE}`).first().click();
    await button(page, 'Remove from library').click();
    await dialog(page, `Remove “${TITLE}”?`).getByRole('button', { name: 'Remove' }).click();
    await expect(allBooks(page)).toHaveCount(0);
    await expectNoPanel(page);
    for (const table of ['series', 'shelves', 'saved_vocab']) {
      await execute(`DELETE FROM ${table}`);
    }
    await importBooks(page, epubFile('book.epub', VOLUME));
    await expect(allBooks(page).getByRole('listitem')).toHaveCount(1);
    const [again] = await runSql<{ id: string }>(page, 'query', 'SELECT id FROM books');
    expect(again?.id).not.toBe(book.id);
    expect(await contents(page)).toMatchObject({ progress: [], highlights: [], vocab: [] });

    await openSettings(page);
    await pickBackup(page, json);
    const preview = restoring(page);
    for (const row of [
      'Books on this device1 of 1',
      'Reading positions1',
      'Bookmarks1',
      'Highlights1',
      'Shelves1',
      'Glossary entries1',
      'Saved words1',
    ]) {
      await expect(preview).toContainText(row);
    }
    await expect(preview).not.toContainText('on this device yet');
    // Nothing has happened yet.
    expect(await contents(page)).toMatchObject({ progress: [], highlights: [], vocab: [] });
    await preview.getByRole('button', { name: 'Restore', exact: true }).click();
    await expectNoPanel(page);
    await expect(toast(page)).toContainText('1 bookmark, 1 highlight, 1 glossary entry');
    expect(await contents(page)).toEqual(original);
    // Settings were not asked for.
    await expect(page.getByRole('radio', { name: 'Dark Gray' })).toBeChecked();

    // The same once more, this time with the settings.
    await pickBackup(page, json);
    await restoring(page).getByText('Also restore themes & reader settings').click();
    await restoring(page).getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(toast(page)).toContainText('nothing new in this backup');
    expect(await contents(page)).toEqual(original);
    await expect(page.getByRole('radio', { name: 'Warm Sepia' })).toBeChecked();
    // The keys of this device are still there.
    const [keys] = await runSql(
      page,
      'query',
      "SELECT value_json FROM app_settings WHERE key = 'translation'",
    );
    expect(keys).toEqual({ value_json: JSON.stringify(translation) });

    await openLibrary(page);
    await openFromLibrary(page, TITLE);
    await expect(page.getByRole('contentinfo')).toHaveText(percent ?? '');
  });

  test('keep the newer position, and name the books that are missing', async ({ page }) => {
    await openLibrary(page);
    await importBooks(
      page,
      epubFile('a.epub', { title: 'Here' }),
      epubFile('b.epub', { title: 'Elsewhere' }),
    );
    await expect(allBooks(page).getByRole('listitem')).toHaveCount(2);
    const setProgress = (percent: number, time: number) =>
      runSql(
        page,
        'execute',
        `INSERT INTO progress (book_id, percent, updated_at)
         SELECT id, ?, ? FROM books WHERE title = 'Here'
         ON CONFLICT (book_id) DO UPDATE SET percent = excluded.percent, updated_at = excluded.updated_at`,
        [percent, time],
      );
    const progress = () => runSql(page, 'query', 'SELECT percent, updated_at FROM progress');
    await setProgress(30, 2000);
    await openSettings(page);
    const { json } = await exportBackup(page);
    // Only the name of the file counts, and this one does not exist here.
    const elsewhere = json.replace(/("fileHash": ")\w+(",\s+"title": "Elsewhere")/, '$1abc$2');
    expect(elsewhere).not.toBe(json);
    const restore = async () => {
      await pickBackup(page, elsewhere);
      await expect(restoring(page)).toContainText('Books on this device1 of 2');
      await expect(restoring(page)).toContainText(
        '1 book in this backup isn’t on this device yet.',
      );
      await restoring(page).getByText('Show titles').click();
      await expect(restoring(page).getByRole('listitem')).toHaveText('Elsewhere');
      await restoring(page).getByRole('button', { name: 'Restore', exact: true }).click();
      await expectNoPanel(page);
    };

    await setProgress(80, 3000);
    await restore();
    expect(await progress()).toEqual([{ percent: 80, updated_at: 3000 }]);
    await setProgress(10, 1000);
    await restore();
    expect(await progress()).toEqual([{ percent: 30, updated_at: 2000 }]);
    expect(await runSql(page, 'query', 'SELECT COUNT(*) AS n FROM books')).toEqual([{ n: 2 }]);
  });

  test('explain why a file cannot be used, and change nothing', async ({ page, problems }) => {
    await openSettings(page);
    const { json } = await exportBackup(page);
    await pickBackup(page, json.slice(0, 200));
    await expect(toast(page)).toContainText('This file isn’t a Kanso backup, or it is damaged.');
    await pickBackup(page, json.replace('"version": 1', '"version": 2'));
    await expect(toast(page)).toContainText('comes from a newer version of Kanso');
    await expect(restoring(page)).toHaveCount(0);
    // The reasons are only for developers.
    expect(problems.splice(0)).toEqual([
      expect.stringContaining('Not a usable backup'),
      expect.stringContaining('Not a usable backup'),
    ]);

    // Closing the dialog, and a reload while it is open, leave nothing behind.
    await pickBackup(page, json);
    await restoring(page).getByRole('button', { name: 'Cancel' }).click();
    await expectNoPanel(page);
    await pickBackup(page, json);
    await expect(restoring(page)).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expectNoPanel(page);
  });
});
