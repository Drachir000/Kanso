import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ComicArchive } from '@/engines/comic/comic-archive';
import { decodeForDisplay, type DisplayImage } from '@/engines/comic/image-decoder';
import { ComicPreloader, type LivePages } from '@/engines/comic/preloader';
import { sha256Of } from '../fixtures/images';
import {
  createReaderCbz,
  OVERSIZED_PAGE,
  READER_PAGES,
  readerPages,
} from '../fixtures/synthetic-comic';
import { InThreadArchiveWorker } from '../helpers/in-thread-archive-worker';

/** Counts object URLs like a browser, and how many there were at most. */
const urls = { live: new Set<string>(), created: 0, revoked: 0, peak: 0 };

beforeEach(() => {
  Object.assign(urls, { live: new Set(), created: 0, revoked: 0, peak: 0 });
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:${(urls.created += 1)}`;
    urls.live.add(url);
    urls.peak = Math.max(urls.peak, urls.live.size);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    // Nothing may be given back twice.
    expect(urls.live.delete(url)).toBe(true);
    urls.revoked += 1;
  });
});

const PAGE_COUNT = 300;
const at = (page: number) => ({ first: page, last: page });

/** A comic whose steps the test finishes by hand, unless `isInstant`. */
function openFake({ isInstant = true, brokenPages = [] as number[] } = {}) {
  /** Page numbers, in the order in which they were unpacked. */
  const extracted: number[] = [];
  const waiting: (() => void)[] = [];
  const pause = () =>
    isInstant ? Promise.resolve() : new Promise<void>((resolve) => waiting.push(resolve));

  const archive = {
    getManifest: () => ({
      archiveType: 'zip' as const,
      comicInfo: null,
      pages: Array.from({ length: PAGE_COUNT }, (_, index) => ({
        path: `${index}.png`,
        size: 1,
        mimeType: 'image/png',
        format: 'png',
        width: 2,
        height: 3,
      })),
    }),
    extractRawPage: vi.fn(async (index: number) => {
      extracted.push(index);
      await pause();
      return { bytes: Uint8Array.of(index), mimeType: 'image/png', filename: `${index}.png` };
    }),
    close: vi.fn(() => Promise.resolve()),
  };
  const decode = async ({ bytes }: { bytes: Uint8Array }): Promise<DisplayImage> => {
    await pause();
    if (brokenPages.includes(bytes[0] ?? -1)) throw new Error('The image cannot be shown');
    return {
      displayUrl: URL.createObjectURL(new Blob()),
      naturalWidth: 2,
      naturalHeight: 3,
      displayWidth: 2,
      displayHeight: 3,
      wasDownscaled: false,
    };
  };
  let pages: LivePages = new Map();
  const preloader = new ComicPreloader(archive, (live) => (pages = live), decode);

  return {
    preloader,
    archive,
    extracted,
    pages: () => [...pages.keys()].toSorted((a, b) => a - b),
    stateOf: (index: number) => pages.get(index)?.status,
    urlOf: (index: number) => {
      const page = pages.get(index);
      return page?.status === 'ready' ? page.image.displayUrl : undefined;
    },
    /** Finishes one step of loading. */
    finishStep: async () => {
      waiting.shift()?.();
      await new Promise((resolve) => setTimeout(resolve));
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));
const expectBalance = (live: number) => {
  expect(urls.live.size).toBe(live);
  expect(urls.created - urls.revoked).toBe(live);
};

describe('ComicPreloader', () => {
  it('loads the current page first, then those ahead, then the one behind', async () => {
    const { preloader, extracted, pages } = openFake();
    preloader.show(at(10));
    await settle();
    expect(extracted).toEqual([10, 11, 12, 9]);
    expect(pages()).toEqual([9, 10, 11, 12]);
    expectBalance(4);
  });

  it('revokes exactly the evicted page with every turn, forwards and backwards', async () => {
    const { preloader, pages, urlOf } = openFake();
    preloader.show(at(0));
    await settle();
    const visits = [...Array(20).keys(), ...[...Array(19).keys()].reverse()].slice(1);
    let previous = 0;
    for (const page of visits) {
      const evicted = urlOf(page > previous ? page - 2 : page + 3);
      const before = urls.revoked;
      preloader.show(at(page));
      // Without waiting for anything.
      expect(urls.revoked - before).toBe(evicted ? 1 : 0);
      if (evicted) expect(urls.live).not.toContain(evicted);
      await settle();
      expect(pages()).toEqual([page - 1, page, page + 1, page + 2].filter((index) => index >= 0));
      expect(urls.live.size).toBe(pages().length);
      previous = page;
    }
    expect(urls.peak).toBe(4);
    expectBalance(3);
  });

  it('keeps the limit when jumping from page 1 to page 10', async () => {
    const { preloader, pages } = openFake();
    preloader.show(at(0));
    await settle();
    preloader.show(at(9));
    expectBalance(0);
    expect(urls.revoked).toBe(3);
    await settle();
    expect(pages()).toEqual([8, 9, 10, 11]);
    expect(urls.peak).toBe(4);
  });

  it('does not unpack what a fast scrub passes, and never exceeds the limit', async () => {
    const { preloader, extracted, pages, finishStep } = openFake({ isInstant: false });
    for (let page = 0; page < PAGE_COUNT; page += 1) {
      preloader.show(at(page));
      // Loading is much slower than the finger.
      if (page % 25 === 0) await finishStep();
    }
    while (pages().length < 2) await finishStep();
    await finishStep();
    expect(pages()).toEqual([298, 299]);
    expect(extracted.length).toBeLessThan(20);
    expect(urls.peak).toBeLessThanOrEqual(4);
    expectBalance(2);
  });

  it('gives back a page that arrives too late', async () => {
    const { preloader, pages, finishStep, extracted } = openFake({ isInstant: false });
    preloader.show(at(0));
    await finishStep(); // Unpacked, and being decoded.
    preloader.show(at(50));
    await finishStep(); // Decoded, but nobody wants it any more.
    expect(urls.created).toBe(1);
    expectBalance(0);
    expect(pages()).toEqual([]);
    expect(extracted).toEqual([0, 50]);
  });

  it('does not decode a page that is no longer wanted after unpacking', async () => {
    const { preloader, finishStep } = openFake({ isInstant: false });
    preloader.show(at(0));
    preloader.show(at(50));
    await finishStep();
    expect(urls.created).toBe(0);
  });

  it('never loads the same page twice', async () => {
    const { preloader, extracted, finishStep, pages } = openFake({ isInstant: false });
    for (let count = 0; count < 5; count += 1) preloader.show(at(4));
    preloader.show(at(5));
    preloader.show(at(4));
    for (let step = 0; step < 10; step += 1) await finishStep();
    expect(extracted).toEqual([4, 5, 6, 3]);
    expect(pages()).toEqual([3, 4, 5, 6]);
  });

  it('keeps six pages at most with two side by side', async () => {
    const { preloader, pages } = openFake();
    for (const first of [1, 3, 5, 21, 5]) {
      preloader.show({ first, last: first + 1 }, { isTwoUp: true });
      await settle();
    }
    expect(pages()).toEqual([3, 4, 5, 6, 7, 8]);
    expect(urls.peak).toBe(6);
  });

  it('marks a broken page, goes on with the others, and tries again later', async () => {
    const { preloader, stateOf, extracted } = openFake({ brokenPages: [5] });
    preloader.show(at(5));
    await settle();
    expect([4, 5, 6, 7].map(stateOf)).toEqual(['ready', 'failed', 'ready', 'ready']);
    preloader.show(at(6));
    await settle();
    expect(extracted.filter((page) => page === 5)).toHaveLength(1);
    preloader.show(at(50));
    preloader.show(at(5));
    await settle();
    expect(extracted.filter((page) => page === 5)).toHaveLength(2);
  });

  describe('destroy', () => {
    it('gives back everything and closes the archive', async () => {
      const { preloader, archive, pages } = openFake();
      preloader.show(at(10));
      await settle();
      preloader.destroy();
      preloader.destroy();
      expectBalance(0);
      expect(pages()).toEqual([]);
      expect(archive.close).toHaveBeenCalledTimes(1);
      preloader.show(at(3));
      await settle();
      expect(urls.created).toBe(4);
    });

    it.each([0, 1])('also while a page is loading (after %i steps)', async (steps) => {
      const { preloader, finishStep, extracted } = openFake({ isInstant: false });
      preloader.show(at(10));
      for (let step = 0; step < steps; step += 1) await finishStep();
      preloader.destroy();
      await finishStep();
      await finishStep();
      expectBalance(0);
      expect(extracted).toEqual([10]);
    });
  });

  it('hands out the original of a page of which it shows a smaller copy', async () => {
    vi.stubGlobal('Worker', InThreadArchiveWorker);
    // Node.js cannot decode images, so this only knows their sizes.
    vi.stubGlobal('createImageBitmap', () =>
      Promise.resolve({ ...READER_PAGES[OVERSIZED_PAGE], close: () => undefined }),
    );
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext = () => ({ drawImage: () => undefined });
        convertToBlob = () => Promise.resolve(new Blob(['copy']));
      },
    );
    const archive = await ComicArchive.open(createReaderCbz({}));
    expect(archive.getManifest().pages.map(({ width, height }) => ({ width, height }))).toEqual(
      READER_PAGES,
    );
    let pages: LivePages = new Map();
    const preloader = new ComicPreloader(archive, (live) => (pages = live), decodeForDisplay);
    preloader.show(at(OVERSIZED_PAGE));
    await vi.waitFor(() => expect(pages.size).toBe(4));
    expect(pages.get(OVERSIZED_PAGE)).toMatchObject({
      image: { wasDownscaled: true, displayHeight: 4096, naturalHeight: 4200 },
    });

    const original = readerPages()[OVERSIZED_PAGE] ?? new Uint8Array();
    for (let count = 0; count < 2; count += 1) {
      const raw = await preloader.getRawPageForLightbox(OVERSIZED_PAGE);
      expect(sha256Of(raw.bytes)).toBe(sha256Of(original));
      expect(raw).toMatchObject({ filename: 'page 9.png', mimeType: 'image/png' });
    }
    preloader.destroy();
    expectBalance(0);
  });
});
