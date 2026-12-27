import type { Page } from '@playwright/test';
import type { ComicInfoFields } from '../fixtures/synthetic-comic';
import { createReaderCbz } from '../fixtures/synthetic-comic';
import { allBooks, importBooks, type UploadFile } from './book-helpers';
import { expect } from './fixtures';

export const PHONE = { width: 412, height: 915 };
export const DESKTOP = { width: 1600, height: 900 };

export const comicFile = (name: string, bytes: Uint8Array): UploadFile => ({
  name,
  mimeType: 'application/octet-stream',
  buffer: Buffer.from(bytes),
});

export const readerComic = (Title: string, info: ComicInfoFields = {}): UploadFile =>
  comicFile(`${Title}.cbz`, createReaderCbz({ Title, Manga: 'YesAndRightToLeft', ...info }));

/** Imports a comic and opens it at its first page. */
export async function openComic(page: Page, file: UploadFile, title: string): Promise<void> {
  await page.goto('/');
  await importBooks(page, file);
  await openComicFromLibrary(page, title);
  await expectPages(page, [0]);
}

export async function openComicFromLibrary(page: Page, title: string): Promise<void> {
  await allBooks(page).getByRole('button', { name: title }).first().click();
  await expect(viewer(page)).toBeVisible();
}

export const viewer = (page: Page) => page.getByRole('group', { name: 'Pages' });

interface ShownPage {
  /** Counted from 0. */
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Of the image itself. 0 as long as there is none. */
  imageWidth: number;
}

/** All pages of which at least one pixel is on the screen, in reading order. */
export const shownPages = (page: Page): Promise<ShownPage[]> =>
  viewer(page).evaluate((area) => {
    const screen = area.getBoundingClientRect();
    const shown = [...area.querySelectorAll<HTMLElement>('[data-page]')].flatMap((element) => {
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      const isShown =
        right > screen.left + 1 &&
        left < screen.right - 1 &&
        bottom > screen.top + 1 &&
        top < screen.bottom - 1;
      if (!isShown) return [];
      const image = element.querySelector('img');
      const imageWidth = image?.complete ? image.naturalWidth : 0;
      const index = Number(element.dataset['page']);
      return [{ index, x: left, y: top, width, height, imageWidth }];
    });
    return shown.sort((a, b) => a.index - b.index);
  });

/** Waits until exactly these pages are on the screen, with their images, and nothing moves. */
export async function expectPages(page: Page, indices: number[]): Promise<ShownPage[]> {
  let before = '';
  let shown: ShownPage[] = [];
  await expect
    .poll(
      async () => {
        shown = await shownPages(page);
        const now = JSON.stringify(shown);
        const isStill = now === before;
        before = now;
        return {
          isStill,
          loaded: shown.filter(({ imageWidth }) => imageWidth > 0).map(({ index }) => index),
          shown: shown.map(({ index }) => index),
        };
      },
      { intervals: [100] },
    )
    .toEqual({ isStill: true, loaded: indices, shown: indices });
  return shown;
}

export async function showControls(page: Page): Promise<void> {
  const { width, height } = page.viewportSize() ?? PHONE;
  await page.mouse.click(width / 2, height / 2);
  await expect(page.getByRole('button', { name: 'Reading settings' })).toBeVisible();
}

/** Also takes the focus away from the slider, which has its own use for the arrow keys. */
export async function hideControls(page: Page): Promise<void> {
  const { width, height } = page.viewportSize() ?? PHONE;
  await page.mouse.click(width / 2, height / 2);
  await expect(page.getByRole('button', { name: 'Reading settings' })).toBeHidden();
}

/** Opens the settings, picks one option and hides everything again. */
export async function chooseSetting(
  page: Page,
  tab: 'Reading Mode' | 'Page Layout',
  group: string,
  option: string,
): Promise<void> {
  await showControls(page);
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await page.getByRole('tab', { name: tab }).click();
  await page.getByRole('group', { name: group }).getByText(option, { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await hideControls(page);
}

export const chooseMode = (page: Page, mode: string) =>
  chooseSetting(page, 'Reading Mode', 'Reading Mode for this comic', mode);

interface TrackedUrls {
  live: Set<string>;
  /** Exist already, and belong to the library. */
  ignored: Set<string>;
  peak: number;
  revoked: number;
}

/** Has to run before the app starts. Follows every object URL from the moment it is created. */
export const trackUrls = (page: Page) =>
  page.addInitScript(() => {
    const urls: TrackedUrls = { live: new Set(), ignored: new Set(), peak: 0, revoked: 0 };
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (object) => {
      const url = create(object);
      urls.live.add(url);
      const own = [...urls.live].filter((known) => !urls.ignored.has(known));
      urls.peak = Math.max(urls.peak, own.length);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      if (urls.live.delete(url)) urls.revoked += 1;
      revoke(url);
    };
    Object.assign(window, { trackedUrls: urls });
  });

/** Forgets everything until now. */
export const startCountingUrls = (page: Page) =>
  page.evaluate(() => {
    const { trackedUrls } = window as unknown as { trackedUrls: TrackedUrls };
    Object.assign(trackedUrls, { ignored: new Set(trackedUrls.live), peak: 0, revoked: 0 });
  });

export const countUrls = (page: Page) =>
  page.evaluate(() => {
    const { live, ignored, peak, revoked } = (window as unknown as { trackedUrls: TrackedUrls })
      .trackedUrls;
    return { live: [...live].filter((url) => !ignored.has(url)).length, peak, revoked };
  });
