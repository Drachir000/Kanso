// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FileUnavailableError } from '@/adapters/filesystem/types';
import type { ComicInfo } from '@/core/comic-info';
import type { ExchangedPosition } from '@/core/jellyfin';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import type { DisplayImage } from '@/engines/comic/image-decoder';
import type * as AnnotationService from '@/services/annotation-service';
import type * as LibraryService from '@/services/library-service';
import { ProgressSaver, type ProgressUpdate } from '@/services/progress-service';
import { comicModeFor, useComicStore, type ComicView } from '@/store/comic-store';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';

const ORIGINAL = { bytes: Uint8Array.of(1, 2, 3), mimeType: 'image/png', filename: '1.png' };

const mocks = vi.hoisted(() => ({
  getProgress: vi.fn(),
  loadBookBytes: vi.fn(),
  markOpened: vi.fn(() => Promise.resolve()),
  schedule: vi.fn<(update: ProgressUpdate) => void>(),
  closeSaver: vi.fn(() => Promise.resolve()),
  saveSetting: vi.fn(() => Promise.resolve()),
  openArchive: vi.fn(),
  extractRawPage: vi.fn(),
  closeArchive: vi.fn(() => Promise.resolve()),
  decode: vi.fn(),
}));

const jellyfin = vi.hoisted(() => ({
  bookFinished: vi.fn(() => Promise.resolve()),
  receiveNewerPosition: vi.fn<() => Promise<ExchangedPosition | null>>(),
  syncAfterReading: vi.fn(() => Promise.resolve()),
}));

const session = vi.hoisted(() => ({
  start: vi.fn(),
  noteActivity: vi.fn(),
  close: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/services/jellyfin-service', () => jellyfin);
vi.mock('@/services/stats-service', () => ({ ReadingSessionTracker: vi.fn(() => session) }));
vi.mock('@/engines/comic/comic-archive', () => ({ ComicArchive: { open: mocks.openArchive } }));
vi.mock('@/engines/comic/image-decoder', () => ({ decodeForDisplay: mocks.decode }));
vi.mock('@/services/library-service', async (importOriginal) => ({
  ...(await importOriginal<typeof LibraryService>()),
  loadBookBytes: mocks.loadBookBytes,
  listBooks: () => Promise.resolve([]),
}));
const annotations = vi.hoisted(() => ({
  listBookmarks: vi.fn(() => Promise.resolve([])),
  listHighlights: vi.fn(() => Promise.resolve([])),
  createBookmark: vi.fn((bookmark: object) =>
    Promise.resolve({ id: 'new', label: '', locationCfi: null, createdAt: 9, ...bookmark }),
  ),
}));
vi.mock('@/services/annotation-service', async (importOriginal) => ({
  ...(await importOriginal<typeof AnnotationService>()),
  ...annotations,
}));
vi.mock('@/services/series-service', () => ({ listSeries: () => Promise.resolve([]) }));
vi.mock('@/services/shelf-service', () => ({ listShelves: () => Promise.resolve([]) }));
vi.mock('@/services/settings-service', () => ({ saveSetting: mocks.saveSetting }));
vi.mock('@/services/progress-service', () => ({
  getProgress: mocks.getProgress,
  markOpened: mocks.markOpened,
  ProgressSaver: vi.fn(() => ({ schedule: mocks.schedule, close: mocks.closeSaver })),
}));

const book = { id: 'c', format: 'cbz', title: 'Tide' } as LibraryService.LibraryBook;
const revoke = vi.fn<(url: string) => void>();
const store = () => useComicStore.getState();
const info = (isManga: boolean | null) => ({ isManga }) as ComicInfo;

function provideComic(comicInfo: ComicInfo | null = null, pageCount = 12) {
  mocks.openArchive.mockResolvedValue({
    getManifest: () => ({
      archiveType: 'zip',
      comicInfo,
      pages: Array.from({ length: pageCount }, (_, index) => ({
        path: `${index}.png`,
        width: index === 1 ? null : 600,
        height: index === 1 ? null : 900,
      })),
    }),
    extractRawPage: mocks.extractRawPage,
    close: mocks.closeArchive,
  });
}

async function open(): Promise<() => void> {
  const close = store().openComic(book);
  await vi.waitFor(() => expect(store().phase).toBe('reading'));
  return close;
}

function attachView() {
  const view = { step: vi.fn(), goTo: vi.fn(), focus: vi.fn() } satisfies ComicView;
  store().attachView(view);
  return view;
}

const press = (key: string, init: KeyboardEventInit = {}, target: Element = document.body) => {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init });
  target.addEventListener('keydown', (heard) => store().handleKey(heard as KeyboardEvent), {
    once: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
  useSettingsStore.getState().hydrate(DEFAULT_APP_SETTINGS);
  useUiStore.setState({ panel: null, lightbox: null, toast: null, returnStack: [] });
  mocks.loadBookBytes.mockResolvedValue(Uint8Array.of(9));
  mocks.getProgress.mockResolvedValue(null);
  jellyfin.receiveNewerPosition.mockResolvedValue(null);
  mocks.extractRawPage.mockResolvedValue(ORIGINAL);
  mocks.decode.mockImplementation((): Promise<DisplayImage> =>
    Promise.resolve({
      displayUrl: 'blob:x',
      naturalWidth: 600,
      naturalHeight: 900,
      displayWidth: 600,
      displayHeight: 900,
      wasDownscaled: false,
    }),
  );
  // jsdom has no object URLs.
  Object.assign(URL, { revokeObjectURL: revoke });
  provideComic();
});

describe('opening a comic', () => {
  it('goes to the saved page, and never saves the position it opened at', async () => {
    mocks.getProgress.mockResolvedValue({ pageIndex: 7, scrollFraction: 0.4 });
    const close = await open();
    expect(store().position).toEqual({ pageIndex: 7, fraction: 0.4 });
    // A large comic must not be in memory twice.
    expect(mocks.openArchive).toHaveBeenCalledWith(Uint8Array.of(9), { transfer: true });
    expect(mocks.markOpened).toHaveBeenCalledWith('c');

    store().showPages({ first: 7, last: 7 }, false);
    await vi.waitFor(() => expect(store().pages.size).toBe(4));
    expect(mocks.schedule).not.toHaveBeenCalled();

    store().moveTo({ pageIndex: 8, fraction: 0 }, 75);
    expect(mocks.schedule.mock.calls).toEqual([[{ pageIndex: 8, scrollFraction: 0, percent: 75 }]]);

    close();
    expect(mocks.closeSaver).toHaveBeenCalled();
    expect(mocks.closeArchive).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledTimes(4);
    expect(store()).toMatchObject({ phase: 'opening', book: null, sizes: [] });
    expect(store().pages.size).toBe(0);
  });

  it('starts at the last page if the file has become shorter', async () => {
    mocks.getProgress.mockResolvedValue({ pageIndex: 99, scrollFraction: 0 });
    await open();
    expect(store().position.pageIndex).toBe(11);
  });

  it('corrects the size of a page as soon as it was decoded', async () => {
    await open();
    expect(store().sizes[1]).toBeNull();
    store().showPages({ first: 0, last: 0 }, false);
    await vi.waitFor(() => expect(store().sizes[1]).toEqual({ width: 600, height: 900 }));
    const { sizes } = store();
    store().showPages({ first: 4, last: 4 }, false);
    await vi.waitFor(() => expect(store().pages.has(3)).toBe(true));
    // The layout depends on this, and nothing about it has changed.
    expect(store().sizes).toBe(sizes);
  });

  it('says why a comic cannot be opened', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.openArchive.mockRejectedValue(new Error('A part of the archive is missing'));
    store().openComic(book);
    await vi.waitFor(() => expect(store().phase).toBe('unreadable'));
    expect(store()).toMatchObject({
      problem: 'A part of the archive is missing',
      fileProblem: null,
    });
    expect(mocks.markOpened).not.toHaveBeenCalled();
  });

  it('says when the file of a comic was moved, and keeps the place in it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.loadBookBytes.mockRejectedValue(new FileUnavailableError('missing', '/sdcard/a.cbz'));
    const close = store().openComic(book);
    await vi.waitFor(() => expect(store().phase).toBe('unreadable'));
    expect(store().fileProblem).toBe('missing');
    close();
    expect(mocks.schedule).not.toHaveBeenCalled();
  });

  it('closes an archive that was still opening when the reader left', async () => {
    const close = store().openComic(book);
    await vi.waitFor(() => expect(mocks.openArchive).toHaveBeenCalled());
    close();
    await vi.waitFor(() => expect(mocks.closeArchive).toHaveBeenCalledTimes(1));
    expect(store().phase).toBe('opening');
  });

  it('does not even open the archive if the reader left before that', async () => {
    const close = store().openComic(book);
    close();
    await new Promise((resolve) => setTimeout(resolve));
    expect(mocks.openArchive).not.toHaveBeenCalled();
  });
});

describe('the reading mode', () => {
  const settings = () => useSettingsStore.getState();
  const mode = () => comicModeFor(store(), settings());

  it.each([
    [true, 'manga-rtl'],
    [false, 'comic-ltr'],
    [null, 'manga-rtl'],
  ] as const)(
    'is detected if the comic says about being a manga: %s',
    async (isManga, expected) => {
      provideComic(info(isManga));
      await open();
      expect(mode()).toBe(expected);
    },
  );

  it('can be chosen for one comic, and be detected again', async () => {
    provideComic(info(true));
    await open();
    await settings().setComicMode('c', 'webtoon');
    await settings().setComicMode('other', 'comic-ltr');
    expect(mode()).toBe('webtoon');
    expect(mocks.saveSetting).toHaveBeenLastCalledWith('comicReadingModes', {
      c: 'webtoon',
      other: 'comic-ltr',
    });
    await settings().setComicMode('c', null);
    expect(mode()).toBe('manga-rtl');
    expect(settings().comicReadingModes).toEqual({ other: 'comic-ltr' });
  });

  it('follows the default otherwise', async () => {
    await open();
    await settings().changeComicPreset({ readingMode: 'vertical-paginated' });
    expect(mode()).toBe('vertical-paginated');
  });
});

describe('keys', () => {
  it.each([
    ['manga-rtl', 'ArrowLeft', 'forward'],
    ['manga-rtl', 'ArrowRight', 'back'],
    ['comic-ltr', 'ArrowLeft', 'back'],
    ['comic-ltr', 'ArrowRight', 'forward'],
    ['vertical-paginated', 'ArrowDown', 'forward'],
    ['vertical-paginated', 'ArrowUp', 'back'],
    ['webtoon', 'ArrowRight', 'forward'],
    ['webtoon', 'ArrowLeft', 'back'],
  ] as const)('%s: %s goes %s and hides the controls', async (mode, key, direction) => {
    await open();
    const view = attachView();
    await useSettingsStore.getState().setComicMode('c', mode);
    store().setHudVisible(true);
    expect(press(key)).toBe(true);
    expect(view.step.mock.calls).toEqual([[direction]]);
    expect(store().hudVisible).toBe(false);
  });

  it('leaves scrolling a webtoon to the browser, which needs the focus there', async () => {
    await open();
    const view = attachView();
    await useSettingsStore.getState().setComicMode('c', 'webtoon');
    for (const key of ['ArrowDown', 'ArrowUp', ' ', 'PageDown']) expect(press(key)).toBe(false);
    expect(view.focus).toHaveBeenCalledTimes(4);
    expect(view.step).not.toHaveBeenCalled();
    press(' ', {}, document.body.appendChild(document.createElement('button')));
    expect(view.focus).toHaveBeenCalledTimes(4);
  });

  it('ignores keys with another meaning', async () => {
    await open();
    const view = attachView();
    press('ArrowLeft', { altKey: true });
    press('ArrowLeft', { ctrlKey: true });
    press('ArrowLeft', { shiftKey: true });
    press('ArrowLeft', {}, document.body.appendChild(document.createElement('input')));
    press('ArrowLeft', {}, document.body.appendChild(document.createElement('dialog')));
    press('a');
    expect(view.step).not.toHaveBeenCalled();
  });
});

describe('opening a page on the whole screen', () => {
  it('shows the original, and leaves the controls as they were', async () => {
    await open();
    store().setHudVisible(true);
    await store().openPage(0);
    expect(useUiStore.getState().lightbox).toBe(ORIGINAL);
    expect(store().hudVisible).toBe(true);
  });

  it('does nothing if the reader has turned the page in the meantime', async () => {
    await open();
    const opening = store().openPage(0);
    store().showPages({ first: 1, last: 1 }, false);
    await opening;
    expect(useUiStore.getState().lightbox).toBeNull();
  });

  it('says so if it fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open();
    mocks.extractRawPage.mockRejectedValue(new Error('damaged'));
    await store().openPage(0);
    expect(useUiStore.getState().toast?.message).toBe('Couldn’t open the page.');
  });
});

describe('bookmarks', () => {
  const ui = () => useUiStore.getState();

  it('belong to a page, and count for both pages of a spread', async () => {
    const close = await open();
    store().showPages({ first: 4, last: 5 }, true);
    store().moveTo({ pageIndex: 4, fraction: 0 }, 40);
    await store().bookmarkPage();
    expect(annotations.createBookmark.mock.calls).toEqual([
      [{ bookId: 'c', pageIndex: 4, chapterTitle: '', excerpt: '' }],
    ]);
    expect(ui().panel).toEqual({ kind: 'bookmark', id: 'new' });

    const arrived = new Promise((resolve) => {
      window.addEventListener('popstate', resolve, { once: true });
    });
    press('Escape');
    await arrived;
    expect(ui().panel).toBeNull();
    store().showPages({ first: 3, last: 4 }, true);
    await store().bookmarkPage();
    expect(annotations.createBookmark).toHaveBeenCalledTimes(1);
    expect(ui().panel).toEqual({ kind: 'bookmark', id: 'new' });

    // Turning the page closes it.
    store().moveTo({ pageIndex: 6, fraction: 0 }, 60);
    expect(ui().panel).toBeNull();
    close();
  });

  it('lead back to the exact place on the page before', async () => {
    const close = await open();
    const view = attachView();
    store().showPages({ first: 7, last: 7 }, false);
    store().moveTo({ pageIndex: 7, fraction: 0.35 }, 70);
    // Nothing happens on the same page.
    store().jumpToBookmark(7);
    expect(ui().returnStack).toEqual([]);

    store().jumpToBookmark(2);
    expect(view.goTo).toHaveBeenLastCalledWith({ pageIndex: 2, fraction: 0 });
    expect(ui().returnStack).toEqual([
      {
        bookId: 'c',
        bookTitle: expect.any(String) as string,
        format: 'cbz',
        pageIndex: 7,
        scrollFraction: 0.35,
        label: 'Page 8',
      },
    ]);
    store().returnFromJump();
    expect(view.goTo).toHaveBeenLastCalledWith({ pageIndex: 7, fraction: 0.35 });
    expect(ui().returnStack).toEqual([]);
    close();
  });
});

describe('other devices', () => {
  const ui = () => useUiStore.getState();
  const at = (pageIndex: number) => ({ pageIndex, percent: 50, cfi: null });
  const start = async () => {
    let answer!: (position: ExchangedPosition | null) => void;
    jellyfin.receiveNewerPosition.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    mocks.getProgress.mockResolvedValue({ pageIndex: 2, scrollFraction: 0 });
    const close = await open();
    const view = attachView();
    store().showPages({ first: 2, last: 2 }, false);
    const settle = async (newer: ExchangedPosition | null) => {
      answer(newer);
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    return { view, settle, close };
  };

  it('decide where to go on, but there is a way back', async () => {
    const { view, settle, close } = await start();
    await settle(at(6));
    expect(view.goTo.mock.calls).toEqual([[{ pageIndex: 6, fraction: 0 }]]);
    expect(ui().toast?.message).toBe('Moved to where you stopped on another device.');
    expect(ui().returnStack).toMatchObject([{ bookId: 'c', pageIndex: 2, label: 'Page 3' }]);
    close();
  });

  it('can be faster than the first layout', async () => {
    jellyfin.receiveNewerPosition.mockResolvedValue(at(0));
    mocks.getProgress.mockResolvedValue({ pageIndex: 5, scrollFraction: 0.5 });
    const close = await open();
    await vi.waitFor(() => expect(store().position).toEqual({ pageIndex: 0, fraction: 0 }));
    expect(ui().returnStack).toMatchObject([{ pageIndex: 5 }]);
    close();
  });

  it('may have a longer file', async () => {
    const { view, settle, close } = await start();
    await settle(at(99));
    expect(view.goTo.mock.calls).toEqual([[{ pageIndex: 11, fraction: 0 }]]);
    close();
  });

  it('never turn the page of somebody who is reading', async () => {
    const { view, settle, close } = await start();
    store().moveTo({ pageIndex: 3, fraction: 0 }, 33);
    await settle(at(6));
    close();
    const second = await start();
    await second.settle(at(2));
    second.close();
    const third = await start();
    third.close();
    await third.settle(at(6));
    expect([view, second.view, third.view].flatMap(({ goTo }) => goTo.mock.calls)).toEqual([]);
    expect(ui()).toMatchObject({ toast: null, returnStack: [] });
  });

  it('hear about it when the comic is finished or closed', async () => {
    const close = await open();
    const [, , onFinished] = vi.mocked(ProgressSaver).mock.lastCall ?? [];
    onFinished?.();
    expect(jellyfin.bookFinished.mock.calls).toEqual([['c']]);
    close();
    await vi.waitFor(() => expect(jellyfin.syncAfterReading.mock.calls).toEqual([['c']]));
  });
});

describe('the reading time', () => {
  it('is measured from the first page until the comic is closed', async () => {
    const close = await open();
    expect(session.start).toHaveBeenCalledTimes(1);
    session.noteActivity.mockClear();
    store().moveTo({ pageIndex: 1, fraction: 0 }, 10);
    expect(session.noteActivity).toHaveBeenCalledTimes(1);
    store().setHudVisible(true);
    expect(session.noteActivity).toHaveBeenCalledTimes(2);
    close();
    expect(session.close).toHaveBeenCalledTimes(1);
  });

  it('is not measured if the comic cannot be opened', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.openArchive.mockRejectedValueOnce(new Error('damaged'));
    const close = store().openComic(book);
    await vi.waitFor(() => expect(store().phase).toBe('unreadable'));
    expect(session.start).not.toHaveBeenCalled();
    close();
  });
});
