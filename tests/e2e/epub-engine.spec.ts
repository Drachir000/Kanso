import type { Page } from '@playwright/test';
import type * as Wrapper from '../../src/engines/epub/foliate-wrapper';
import { createSyntheticEpub } from '../fixtures/synthetic-epub';
import { BOOK_TRACE, expect, test } from './fixtures';

/*
 * Drives the engine directly, without the app around it. Runs against the dev server, where the
 * page can import single modules.
 */
const WRAPPER_MODULE = '/src/engines/epub/foliate-wrapper.ts';

declare global {
  interface Window {
    reader: Wrapper.FoliateWrapper;
    events: Wrapper.RelocateEvent[];
    links: string[];
    /** Set by the hostile test book if one of its scripts runs. */
    bookScriptRan?: string;
  }
}

/** Opens a book in an empty page of phone size and waits until it is on screen. */
async function openBook(page: Page, bytes: Uint8Array, initialCfi?: string): Promise<void> {
  if (!page.url().endsWith('/manifest.webmanifest')) {
    // Any same-origin page without the app will do.
    await page.goto('/manifest.webmanifest');
  }
  await page.evaluate(
    async ([modulePath, encoded, cfi]) => {
      const { FoliateWrapper } = (await import(modulePath)) as typeof Wrapper;
      (window.reader as Wrapper.FoliateWrapper | undefined)?.destroy();
      document.documentElement.style.cssText = 'margin:0;height:100%';
      document.body.style.cssText = 'margin:0;height:100%';
      document.body.replaceChildren(document.createElement('div'));
      const host = document.body.firstElementChild as HTMLElement;
      host.style.cssText = 'width:100vw;height:100vh';
      window.reader = new FoliateWrapper(host);
      window.events = [];
      window.links = [];
      window.reader.onRelocate((event) => window.events.push(event));
      window.reader.onExternalLink((href) => window.links.push(href));
      const file = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      await window.reader.open(file, 'book.epub', cfi);
    },
    [WRAPPER_MODULE, Buffer.from(bytes).toString('base64'), initialCfi] as const,
  );
}

const events = (page: Page) => page.evaluate(() => window.events);

/** The position once the layout has settled, which may correct the first report slightly. */
async function settledPosition(page: Page): Promise<Wrapper.RelocateEvent> {
  await page.waitForTimeout(150);
  const last = (await events(page)).at(-1);
  if (!last) throw new Error('The engine has not reported a position');
  return last;
}

test.use({ viewport: { width: 412, height: 915 }, trace: BOOK_TRACE });

test('opens at the start and does not call that navigation', async ({ page }) => {
  await openBook(page, createSyntheticEpub().bytes);
  expect(await settledPosition(page)).toMatchObject({ chapterIndex: 0, chapterTitle: 'Chapter 1' });
  expect((await events(page)).every(({ reason }) => reason === 'open')).toBe(true);
});

test('reads the nested table of contents and the metadata', async ({ page }) => {
  const { bytes, cover } = createSyntheticEpub();
  await openBook(page, bytes);

  const outline = await page.evaluate(() => {
    const describe = (items: Wrapper.TocItem[]): unknown[] =>
      items.map(({ label, href, children }) => [label, href, ...describe(children)]);
    return describe(window.reader.getToc());
  });
  const chapter = (n: number) => `OEBPS/text/chapter-${n}.xhtml`;
  expect(outline).toEqual([
    ['Chapter 1', chapter(1), ['The Letter', `${chapter(1)}#p20`]],
    ['Chapter 2', chapter(2)],
    ['Chapter 3', chapter(3)],
    ['Part Two', null, ['Chapter 4', chapter(4)], ['Chapter 5', chapter(5)]],
  ]);

  const metadata = await page.evaluate(async () => {
    const { cover: image, ...rest } = await window.reader.getMetadata();
    return { ...rest, cover: image && { ...image, bytes: Array.from(image.bytes) } };
  });
  expect(metadata).toEqual({
    title: 'The Quiet Harbour',
    author: 'Ada Example',
    language: 'en',
    writingMode: 'ltr',
    cover: { mimeType: 'image/png', bytes: Array.from(cover ?? []) },
  });
});

test('restores a saved position exactly and never reports the start of the chapter', async ({
  page,
}) => {
  const { bytes } = createSyntheticEpub();
  await openBook(page, bytes);
  await page.evaluate(async () => {
    await window.reader.goTo('OEBPS/text/chapter-3.xhtml');
    await window.reader.next();
    await window.reader.next();
  });
  const saved = await settledPosition(page);
  expect(saved).toMatchObject({ reason: 'navigation', chapterIndex: 2 });
  expect(saved.chapterFraction).toBeGreaterThan(0);

  await page.reload();
  await openBook(page, bytes, saved.cfi);
  expect(await settledPosition(page)).toEqual({ ...saved, reason: 'open' });
  expect(new Set((await events(page)).map(({ cfi }) => cfi))).toEqual(new Set([saved.cfi]));
});

test('reports the page that is really visible after going back to a previous chapter', async ({
  page,
}) => {
  const { bytes } = createSyntheticEpub();
  await openBook(page, bytes);
  await page.evaluate(async () => {
    await window.reader.goTo(3);
    await window.reader.prev();
  });
  const position = await settledPosition(page);
  expect(position).toMatchObject({ reason: 'navigation', chapterIndex: 2 });
  expect(position.fraction).toBeCloseTo(0.6);

  // Reopening there must show the same last page.
  await openBook(page, bytes, position.cfi);
  expect(await settledPosition(page)).toEqual({ ...position, reason: 'open' });
});

test('ignores layout changes, so rotating the device keeps the position', async ({ page }) => {
  await openBook(page, createSyntheticEpub().bytes);
  await page.evaluate(() => window.reader.goToFraction(0.5));
  const before = await settledPosition(page);
  const cfisBefore = new Set((await events(page)).map(({ cfi }) => cfi));

  await page.setViewportSize({ width: 915, height: 412 });
  expect(await settledPosition(page)).toEqual(before);
  await page.setViewportSize({ width: 412, height: 915 });
  expect(await settledPosition(page)).toEqual(before);
  expect(new Set((await events(page)).map(({ cfi }) => cfi))).toEqual(cfisBefore);
});

test('falls back to a readable page when the saved position is unusable', async ({ page }) => {
  const { bytes } = createSyntheticEpub();
  // Text that is missing from an existing chapter, a chapter that does not exist, and nonsense.
  await openBook(page, bytes, 'epubcfi(/6/4!/4/9998/1:5)');
  expect(await settledPosition(page)).toMatchObject({ reason: 'open', chapterIndex: 1 });
  for (const cfi of ['epubcfi(/6/998!/4/2)', 'not a position']) {
    await openBook(page, bytes, cfi);
    expect(await settledPosition(page)).toMatchObject({ reason: 'open', chapterIndex: 0 });
  }
});

test('does not lose a jump that is made during a page turn', async ({ page }) => {
  await openBook(page, createSyntheticEpub().bytes);
  await page.evaluate(async () => {
    void window.reader.next();
    await window.reader.goTo('OEBPS/text/chapter-4.xhtml');
  });
  expect(await settledPosition(page)).toMatchObject({ chapterIndex: 3, chapterTitle: 'Chapter 4' });
});

test('ignores targets that the book does not contain', async ({ page }) => {
  await openBook(page, createSyntheticEpub().bytes);
  await page.evaluate(() => window.reader.goTo('OEBPS/text/missing.xhtml'));
  expect(await settledPosition(page)).toMatchObject({ reason: 'open', chapterIndex: 0 });
});

test('never runs scripts from a book and never opens its links by itself', async ({ page }) => {
  const { bytes } = createSyntheticEpub({
    chapterHead: `<script>window.parent.bookScriptRan = 'inline'</script>`,
    firstChapterExtra: `
      <p onclick="window.parent.bookScriptRan = 'handler'">Click me</p>
      <p><a href="javascript:window.parent.bookScriptRan = 'link'">Script link</a></p>
      <p><a href="https://example.com/">Web link</a></p>
      <p><a href="chapter-2.xhtml">Next chapter</a></p>`,
  });
  // Chromium reports the blocked script as an error, which is the point of this test.
  const blocked: string[] = [];
  const isolated = await page.context().newPage();
  isolated.on('console', (message) => blocked.push(message.text()));
  await isolated.setViewportSize({ width: 412, height: 915 });
  await openBook(isolated, bytes);

  const frame = isolated.frames().find((candidate) => candidate.url().startsWith('blob:'));
  await frame?.getByText('Click me').click();
  await frame?.getByText('Script link').click();
  await frame?.getByText('Web link').click();
  expect(await isolated.evaluate(() => window.links)).toEqual([
    expect.stringContaining('javascript:'),
    'https://example.com/',
  ]);
  await frame?.getByText('Next chapter').click();
  await expect.poll(async () => (await settledPosition(isolated)).chapterTitle).toBe('Chapter 2');

  expect(await isolated.evaluate(() => window.bookScriptRan)).toBeUndefined();
  expect(isolated.context().pages()).toHaveLength(2);
  expect(blocked.some((text) => text.includes('Blocked script execution'))).toBe(true);
});

test('closes cleanly at any moment and frees every object URL', async ({ page }) => {
  await page.goto('/manifest.webmanifest');
  await page.evaluate(() => {
    const live = new Set<string>();
    const createObjectURL = URL.createObjectURL.bind(URL);
    const revokeObjectURL = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (object) => {
      const url = createObjectURL(object);
      live.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      live.delete(url);
      revokeObjectURL(url);
    };
    Object.assign(window, { liveUrls: live });
  });
  const { bytes } = createSyntheticEpub({ firstChapterExtra: '<img src="../images/cover.png"/>' });
  const liveUrls = () =>
    page.evaluate(() => (window as unknown as { liveUrls: Set<string> }).liveUrls.size);

  await openBook(page, bytes);
  expect(await liveUrls()).toBeGreaterThan(0);
  await page.evaluate(() => window.reader.destroy());
  expect(await liveUrls()).toBe(0);

  // Leave while the file is parsed, while the page loads, and just after it appeared.
  for (const delay of [0, 2, 5, 10, 20, 40, 80]) {
    await page.evaluate(
      async ([modulePath, encoded, wait]) => {
        const { FoliateWrapper } = (await import(modulePath)) as typeof Wrapper;
        const host = document.createElement('div');
        host.style.cssText = 'width:400px;height:800px';
        document.body.replaceChildren(host);
        const reader = new FoliateWrapper(host);
        reader.setStyles('html { color: red }');
        void reader.open(
          Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)),
          'book.epub',
        );
        await new Promise((resolve) => setTimeout(resolve, wait));
        reader.destroy();
        host.remove();
      },
      [WRAPPER_MODULE, Buffer.from(bytes).toString('base64'), delay] as const,
    );
    await page.waitForTimeout(100);
  }
  expect(await liveUrls()).toBe(0);
});
