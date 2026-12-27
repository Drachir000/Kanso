import type { Frame, Page } from '@playwright/test';
import { createSyntheticEpub, type SyntheticEpubOptions } from '../fixtures/synthetic-epub';
import { expect } from './fixtures';

export interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export function epubFile(name: string, options?: SyntheticEpubOptions): UploadFile {
  return {
    name,
    mimeType: 'application/epub+zip',
    buffer: Buffer.from(createSyntheticEpub(options).bytes),
  };
}

/** Imports files through the file picker, like a user. */
export async function importBooks(page: Page, ...files: UploadFile[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import book' }).click();
  await (await chooser).setFiles(files);
}

export const allBooks = (page: Page) => page.getByRole('list', { name: 'All books' });

/** Opens a book from the list of all books and waits for its text. */
export async function openFromLibrary(page: Page, title: string): Promise<void> {
  await allBooks(page).getByRole('button', { name: title }).first().click();
  await waitForPage(page);
}

/** Waits until the book is open and reacts to the reader. */
export async function waitForPage(page: Page): Promise<void> {
  await expect(page.getByRole('contentinfo')).toHaveText(/%/);
  await expect.poll(() => visibleParagraphs(page)).not.toEqual([]);
}

/**
 * The iframes of all chapters on the page. Continuous scrolling has several. Use `evaluate` only:
 * a locator would make Playwright add its own listeners to the page, which the sandbox blocks with
 * a console error on every click.
 */
export const chapterFrames = (page: Page): Frame[] =>
  page.frames().filter((frame) => frame.url().startsWith('blob:'));

/** The iframe with the current chapter, for books with separate pages. */
export function chapterFrame(page: Page): Frame {
  const frame = chapterFrames(page).at(-1);
  if (!frame) throw new Error('No chapter is open');
  return frame;
}

/**
 * Writing mode and direction of the chapter that was opened. Null for the short moment in which the
 * pages are built again. Chapters that are added around it come later in the list of frames.
 */
export async function chapterStyle(page: Page) {
  const [chapter] = chapterFrames(page);
  if (!chapter) return null;
  try {
    return await chapter.evaluate(() => {
      const body = document.querySelector('body');
      if (!body || document.readyState !== 'complete') return null;
      const { writingMode, direction } = getComputedStyle(body);
      return { writingMode, direction };
    });
  } catch (error) {
    if (chapter.isDetached()) return null;
    throw error;
  }
}

interface Paragraph {
  /** Like `[3.12]`. */
  marker: string;
  /** Where its first line starts: top left, or top right for vertical text. */
  x: number;
  y: number;
  isVisible: boolean;
}

/** Runs in every chapter and returns the results from top to bottom. */
async function inChapters<T>(page: Page, read: () => { top: number; found: T[] }): Promise<T[]> {
  const chapters = await Promise.all(
    chapterFrames(page).map((frame) =>
      frame.evaluate(read).catch((error: unknown) => {
        // The chapter has just been replaced or removed.
        if (frame.isDetached()) return { top: 0, found: [] };
        throw error;
      }),
    ),
  );
  return chapters.sort((a, b) => a.top - b.top).flatMap(({ found }) => found);
}

/** All paragraphs on the page, in order. */
export function paragraphs(page: Page): Promise<Paragraph[]> {
  return inChapters(page, () => {
    const frame = window.frameElement;
    const body = document.querySelector('body');
    // The document of a chapter that is still loading may be empty.
    if (!frame || !body) return { top: 0, found: [] };
    const offset = frame.getBoundingClientRect();

    // What the elements around the iframe leave visible of it.
    const clip = {
      left: 0,
      top: 0,
      right: window.parent.innerWidth,
      bottom: window.parent.innerHeight,
    };
    const parentOf = (node: Element) =>
      node.parentElement ?? (node.getRootNode() as Partial<ShadowRoot>).host ?? null;
    for (let element = parentOf(frame); element; element = parentOf(element)) {
      if (window.parent.getComputedStyle(element).overflowX === 'visible') continue;
      const box = element.getBoundingClientRect();
      clip.left = Math.max(clip.left, box.left);
      clip.top = Math.max(clip.top, box.top);
      clip.right = Math.min(clip.right, box.right);
      clip.bottom = Math.min(clip.bottom, box.bottom);
    }

    const isVertical = getComputedStyle(body).writingMode === 'vertical-rl';
    const found = [...document.querySelectorAll('p')].flatMap((paragraph) => {
      const [box] = paragraph.getClientRects();
      const marker = /^\[[\d.]+\]/.exec(paragraph.textContent)?.[0];
      if (!box || !marker) return [];
      const x = offset.left + (isVertical ? box.right - 1 : box.left);
      const y = offset.top + box.top;
      const isVisible = x >= clip.left && x < clip.right && y > clip.top - 1 && y < clip.bottom;
      return { marker, x, y, isVisible };
    });
    return { top: offset.top, found };
  });
}

/** Markers like `[3.12]` of the paragraphs that begin on the visible page, in order. */
export async function visibleParagraphs(page: Page): Promise<string[]> {
  const all = await paragraphs(page);
  return all.flatMap(({ marker, isVisible }) => (isVisible ? marker : []));
}

/** Middle of the first line of the paragraph or link that starts with `text`, for the mouse. */
export async function positionInBook(page: Page, text: string): Promise<{ x: number; y: number }> {
  for (const chapter of chapterFrames(page)) {
    const position = await chapter.evaluate((start) => {
      const frame = window.frameElement?.getBoundingClientRect();
      const element = [...document.querySelectorAll('a, p')].find(({ textContent }) =>
        textContent.startsWith(start),
      );
      const range = document.createRange();
      if (element) range.selectNodeContents(element);
      const [line] = range.getClientRects();
      if (!frame || !line) return null;
      return {
        x: frame.left + line.left + line.width / 2,
        y: frame.top + line.top + line.height / 2,
      };
    }, text);
    if (position) return position;
  }
  throw new Error(`"${text}" is not on the page`);
}

/** The first element that matches `selector`: its middle in coordinates of the window. */
export async function boxInBook(page: Page, selector: string) {
  for (const chapter of chapterFrames(page)) {
    const box = await chapter.evaluate((query) => {
      const frame = window.frameElement?.getBoundingClientRect();
      const element = document.querySelector(query)?.getBoundingClientRect();
      if (!frame || !element) return null;
      // Pages with a fixed size are scaled as a whole.
      const zoom = frame.width / window.innerWidth;
      return {
        x: frame.left + (element.left + element.width / 2) * zoom,
        y: frame.top + (element.top + element.height / 2) * zoom,
      };
    }, selector);
    if (box) return box;
  }
  throw new Error(`"${selector}" is not on the page`);
}

/** Where the reader is, as the app knows it. */
export async function readerPosition(page: Page) {
  // Page turns are animated, and the layout may settle a moment later.
  await page.waitForTimeout(500);
  return {
    cfi: await page.locator('[data-cfi]').getAttribute('data-cfi'),
    paragraphs: await visibleParagraphs(page),
    percent: await page.getByRole('contentinfo').textContent(),
  };
}

/** Taps the page at a fraction of its width. */
export async function tapPage(page: Page, x: number, y = 0.5): Promise<void> {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.mouse.click(width * x, height * y);
}

/**
 * Playwright's own mouse waits for a script that it injects into every frame during a drag. The
 * sandbox around book pages blocks that script, so this sends the events directly.
 */
export async function dragMouse(
  page: Page,
  from: [number, number],
  to: [number, number],
): Promise<void> {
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
