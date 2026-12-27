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
 * The iframe with the current chapter. Use `evaluate` only: a locator would make Playwright add
 * its own listeners to the page, which the sandbox blocks with a console error on every click.
 */
export function chapterFrame(page: Page): Frame {
  const frame = page.frames().findLast((candidate) => candidate.url().startsWith('blob:'));
  if (!frame) throw new Error('No chapter is open');
  return frame;
}

/** Markers like `[3.12]` of the paragraphs that begin on the visible page, in order. */
export async function visibleParagraphs(page: Page): Promise<string[]> {
  if (!page.frames().some((frame) => frame.url().startsWith('blob:'))) return [];
  const chapter = chapterFrame(page);
  try {
    return await chapter.evaluate(() => {
      const frame = window.frameElement?.getBoundingClientRect();
      if (!frame) return [];
      return [...document.querySelectorAll('p')].flatMap((paragraph) => {
        const [firstLine] = paragraph.getClientRects();
        if (!firstLine) return [];
        const left = frame.left + firstLine.left;
        const isVisible = left >= 0 && left < window.parent.innerWidth;
        return isVisible ? (/^\[[\d.]+\]/.exec(paragraph.textContent) ?? []) : [];
      });
    });
  } catch (error) {
    // The next chapter has just replaced this one.
    if (chapter.isDetached()) return [];
    throw error;
  }
}

/** Middle of the first line of the paragraph or link that starts with `text`, for the mouse. */
export async function positionInBook(page: Page, text: string): Promise<{ x: number; y: number }> {
  const position = await chapterFrame(page).evaluate((start) => {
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
  if (!position) throw new Error(`"${text}" is not in this chapter`);
  return position;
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
