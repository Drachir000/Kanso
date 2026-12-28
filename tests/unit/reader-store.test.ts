// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveReadingLayout,
  type ReadingPreferences,
  type TextLayout,
} from '@/core/reading-mode';
import { FileUnavailableError } from '@/adapters/filesystem/types';
import type { ImageFile } from '@/core/image-file';
import type { SentenceContext } from '@/core/japanese-text';
import type { ExchangedPosition } from '@/core/jellyfin';
import type { JumpTarget, Passage, ReturnSpot } from '@/core/navigation-history';
import {
  DEFAULT_APP_SETTINGS,
  type Bookmark,
  type Highlight,
  type WritingMode,
} from '@/core/types';
import { DEFAULT_PRESETS } from '@/core/typography';
import type {
  FoliateWrapper,
  HighlightActivation,
  KanjiTap,
  RelocateEvent,
  TextSelection,
} from '@/engines/epub/foliate-wrapper';
import type { BookStyles } from '@/engines/epub/style-injector';
import type * as AnnotationService from '@/services/annotation-service';
import type * as LibraryService from '@/services/library-service';
import { ProgressSaver, type ProgressUpdate } from '@/services/progress-service';
import { useAnnotationStore } from '@/store/annotation-store';
import { useHintStore } from '@/store/hint-store';
import { useReaderStore } from '@/store/reader-store';
import { useSearchStore } from '@/store/search-store';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';

/** Replaces the engine. Tests emit its events by hand. */
class FakeEngine {
  static latest: FakeEngine;
  relocate!: (event: RelocateEvent) => void;
  tap!: (point: { clientX: number; clientY: number }) => void;
  link!: (href: string) => void;
  activateImage!: (loading: Promise<ImageFile>) => void;
  open =
    vi.fn<
      (bytes: Uint8Array, name: string, place?: JumpTarget, fraction?: number) => Promise<void>
    >();
  resume = vi.fn<(cfi: string | null, fraction: number) => Promise<void>>(() => Promise.resolve());
  next = vi.fn(() => Promise.resolve());
  prev = vi.fn(() => Promise.resolve());
  destroy = vi.fn();
  setStyles = vi.fn<(changes: Partial<BookStyles>) => void>();
  setPreferences = vi.fn<(preferences: ReadingPreferences) => Promise<void>>(() =>
    Promise.resolve(),
  );
  layout!: Parameters<FoliateWrapper['onLayout']>[0];
  onKeydown = vi.fn();
  select!: (selection: TextSelection | null) => void;
  activateHighlight!: (activation: HighlightActivation) => void;
  tapKanji!: (tap: KanjiTap) => void;
  setKanjiTapMode = vi.fn<(enabled: boolean) => void>();
  setEdgeDrag = vi.fn();
  unfollowPassage = vi.fn();
  /** Set while something wants to stay next to a passage. */
  leavePassage: (() => void) | null = null;
  followPassage = vi.fn((_passage: Passage, onMove: () => void) => {
    this.leavePassage = onMove;
    return { box: { left: 0, top: 0, right: 40, bottom: 20 }, isVertical: false };
  });
  addHighlight = vi.fn<(highlight: Highlight) => void>();
  updateHighlight = vi.fn<(highlight: Highlight) => void>();
  removeHighlight = vi.fn<(id: string) => void>();
  clearSelection = vi.fn(() => this.select(null));
  visibleCfi = '';
  isLocationVisible = (cfi: string) => cfi === this.visibleCfi;
  getExcerpt = () => 'How the page begins';
  goTo = vi.fn<(target: JumpTarget) => Promise<void>>(() => Promise.resolve());
  getToc = () => [];
  constructor() {
    FakeEngine.latest = this;
    this.open.mockResolvedValue();
  }
  onRelocate(listener: FakeEngine['relocate']) {
    this.relocate = listener;
  }
  onLayout(listener: FakeEngine['layout']) {
    this.layout = listener;
  }
  onTap(listener: FakeEngine['tap']) {
    this.tap = listener;
  }
  onExternalLink(listener: FakeEngine['link']) {
    this.link = listener;
  }
  onSelectionChange(listener: FakeEngine['select']) {
    this.select = listener;
  }
  onHighlightActivate(listener: FakeEngine['activateHighlight']) {
    this.activateHighlight = listener;
  }
  onKanjiTap(listener: FakeEngine['tapKanji']) {
    this.tapKanji = listener;
  }
  onImageActivate(listener: FakeEngine['activateImage']) {
    this.activateImage = listener;
  }
}

const services = vi.hoisted(() => ({
  getBookById: vi.fn(),
  getProgress: vi.fn(),
  loadBookBytes: vi.fn(() => Promise.resolve(new Uint8Array())),
  saveWritingMode: vi.fn<(id: string, mode: WritingMode) => Promise<void>>(),
  saveSetting: vi.fn<(key: string, value: unknown) => Promise<void>>(),
  markOpened: vi.fn(() => Promise.resolve()),
  schedule: vi.fn<(update: ProgressUpdate) => void>(),
  close: vi.fn(() => Promise.resolve()),
  loadFonts: vi.fn<(fonts: readonly { id: string }[]) => Promise<string>>((fonts) =>
    Promise.resolve(`fonts: ${fonts.map(({ id }) => id).join()}`),
  ),
  closeFonts: vi.fn(),
}));
const annotations = vi.hoisted(() => ({
  listBookmarks: vi.fn<() => Promise<Bookmark[]>>(),
  listHighlights: vi.fn<() => Promise<Highlight[]>>(),
  insertBookmark: vi.fn(() => Promise.resolve()),
  createBookmark: vi.fn((bookmark: object) =>
    Promise.resolve({ id: 'new', label: '', pageIndex: null, createdAt: 9, ...bookmark }),
  ),
  createHighlight: vi.fn((highlight: object) =>
    Promise.resolve({ id: 'new', note: '', createdAt: 9, updatedAt: 9, ...highlight }),
  ),
  insertHighlight: vi.fn(() => Promise.resolve()),
  updateHighlight: vi.fn(() => Promise.resolve()),
  deleteHighlight: vi.fn(() => Promise.resolve()),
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

const japanese = vi.hoisted(() => ({
  warmUp: vi.fn<() => Promise<void>>(),
  getKanjiHint: vi.fn<(context: SentenceContext) => Promise<object | null>>(),
  dispose: vi.fn(),
}));

vi.mock('@/services/jellyfin-service', () => jellyfin);
vi.mock('@/services/stats-service', () => ({ ReadingSessionTracker: vi.fn(() => session) }));
vi.mock('@/services/japanese-service', () => ({ japaneseService: japanese }));
vi.mock('@/engines/epub/foliate-wrapper', () => ({
  FoliateWrapper: vi.fn(() => new FakeEngine()),
}));
vi.mock('@/services/library-service', async (importOriginal) => ({
  ...(await importOriginal<typeof LibraryService>()),
  getBookById: services.getBookById,
  saveWritingMode: services.saveWritingMode,
  loadBookBytes: services.loadBookBytes,
  listBooks: () => Promise.resolve([]),
}));
vi.mock('@/services/annotation-service', async (importOriginal) => ({
  ...(await importOriginal<typeof AnnotationService>()),
  ...annotations,
}));
vi.mock('@/services/series-service', () => ({ listSeries: () => Promise.resolve([]) }));
vi.mock('@/services/shelf-service', () => ({ listShelves: () => Promise.resolve([]) }));
vi.mock('@/services/settings-service', () => ({ saveSetting: services.saveSetting }));
vi.mock('@/services/font-service', () => ({
  FontLoader: vi.fn(() => ({ load: services.loadFonts, close: services.closeFonts })),
}));
vi.mock('@/services/progress-service', () => ({
  getProgress: services.getProgress,
  markOpened: services.markOpened,
  ProgressSaver: vi.fn(() => ({ schedule: services.schedule, close: services.close })),
}));

const position = (reason: RelocateEvent['reason'], percent: number): RelocateEvent => ({
  reason,
  cfi: `cfi-${percent}`,
  chapterIndex: 2,
  charOffset: percent * 10,
  chapterTitle: 'Chapter 3',
  tocItemId: 3,
  chapterFraction: 0.5,
  fraction: percent / 100,
  percent,
});

function open(bookId = 'b'): () => void {
  const host = document.createElement('div');
  host.getBoundingClientRect = () => ({ left: 100, top: 0, width: 400, height: 800 }) as DOMRect;
  return useReaderStore.getState().openBook({ bookId, host, animatePageTurns: false });
}

const phase = () => useReaderStore.getState().phase;

beforeEach(() => {
  vi.clearAllMocks();
  useSettingsStore.getState().hydrate(DEFAULT_APP_SETTINGS);
  services.saveWritingMode.mockResolvedValue();
  services.saveSetting.mockResolvedValue();
  services.getBookById.mockResolvedValue({
    id: 'b',
    filePath: 'books/b.epub',
    format: 'epub',
    writingMode: 'auto',
  });
  services.getProgress.mockResolvedValue({ locationCfi: 'cfi-40', percent: 40 });
  jellyfin.receiveNewerPosition.mockResolvedValue(null);
  annotations.listBookmarks.mockResolvedValue([]);
  annotations.listHighlights.mockResolvedValue([]);
});

describe('opening a book', () => {
  it('starts at the saved position and never saves the position it opened at', async () => {
    const close = open();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    expect(FakeEngine.latest.open).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      'books/b.epub',
      'cfi-40',
      0.4,
    );
    expect(services.markOpened).toHaveBeenCalledWith('b');

    FakeEngine.latest.relocate(position('open', 0));
    expect(useReaderStore.getState().position?.percent).toBe(0);
    // Neither is the position after a change of the reading mode.
    FakeEngine.latest.relocate(position('layout', 3));
    expect(useReaderStore.getState().position?.percent).toBe(3);
    expect(services.schedule).not.toHaveBeenCalled();

    FakeEngine.latest.relocate(position('navigation', 45));
    expect(services.schedule.mock.calls).toEqual([
      [
        {
          locationCfi: 'cfi-45',
          chapterIndex: 2,
          charOffset: 450,
          scrollFraction: 0.5,
          percent: 45,
        },
      ],
    ]);

    close();
    expect(FakeEngine.latest.destroy).toHaveBeenCalled();
    expect(services.close).toHaveBeenCalled();
    expect(useReaderStore.getState()).toMatchObject({ phase: 'opening', book: null });
  });

  it.each(['cbz', 'cbr', 'cb7'])('never gives a %s comic to the engine', async (format) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const comic = { id: 'b', filePath: `books/b.${format}`, format, writingMode: 'auto' };
    services.getBookById.mockResolvedValue(comic);
    const close = open();
    await vi.waitFor(() => expect(phase()).toBe('unreadable'));
    expect(logged).toHaveBeenCalled();

    close();
    expect(services.loadBookBytes).not.toHaveBeenCalled();
    expect(FakeEngine.latest.open).not.toHaveBeenCalled();
    // It was not read, so it does not belong to the books to continue with.
    expect(services.markOpened).not.toHaveBeenCalled();
    expect(services.schedule).not.toHaveBeenCalled();
    expect(useReaderStore.getState()).toMatchObject({ phase: 'opening', book: null });
  });

  it('says when the book is missing or unreadable', async () => {
    services.getBookById.mockResolvedValue(null);
    open()();
    open();
    await vi.waitFor(() => expect(phase()).toBe('missing'));

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    services.getBookById.mockRejectedValue(new Error('broken'));
    open();
    await vi.waitFor(() => expect(phase()).toBe('unreadable'));
    expect(useReaderStore.getState()).toMatchObject({ problem: 'broken', fileProblem: null });
  });

  it.each(['missing', 'no-access'] as const)('says when the file is %s', async (reason) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    services.loadBookBytes.mockRejectedValue(new FileUnavailableError(reason, '/sdcard/a.epub'));
    const close = open();
    await vi.waitFor(() => expect(phase()).toBe('unreadable'));
    expect(useReaderStore.getState().fileProblem).toBe(reason);
    // The place in the book is kept for when the file is back.
    expect(services.markOpened).not.toHaveBeenCalled();
    close();
    expect(services.schedule).not.toHaveBeenCalled();
    expect(useReaderStore.getState().fileProblem).toBeNull();
  });

  it('closing the first of two quick opens does not affect the second', async () => {
    const closeFirst = open();
    open();
    const second = FakeEngine.latest;
    closeFirst();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    useReaderStore.getState().stepForward();
    expect(second.next).toHaveBeenCalledTimes(1);
    expect(second.destroy).not.toHaveBeenCalled();
  });
});

const press = (key: string, init: KeyboardEventInit = {}, target = document.body) => {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
  Object.defineProperty(event, 'target', { value: target });
  useReaderStore.getState().handleKey(event);
  return event.defaultPrevented;
};

describe('reading options', () => {
  const store = () => useReaderStore.getState();
  const used = () => FakeEngine.latest.setPreferences.mock.lastCall?.[0];
  /** Answers like the engine does. */
  const show = (detected: TextLayout) => {
    const engine = FakeEngine.latest;
    engine.setPreferences.mockImplementation((preferences) => {
      engine.layout(resolveReadingLayout(preferences, detected));
      return Promise.resolve();
    });
    engine.layout(
      resolveReadingLayout(
        used() ?? { flow: 'paginated', verticalFlow: 'paginated', writingMode: 'auto' },
        detected,
      ),
    );
  };

  async function openAndWait(): Promise<() => void> {
    const close = open();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    return close;
  }

  it('opens a book the way it was read before', async () => {
    useSettingsStore.getState().hydrate({ ...DEFAULT_APP_SETTINGS, readingFlow: 'scrolled' });
    services.getBookById.mockResolvedValue({ id: 'b', filePath: 'b.epub', writingMode: 'rtl' });
    await openAndWait();
    expect(used()).toEqual({ flow: 'scrolled', verticalFlow: 'paginated', writingMode: 'rtl' });
    const { setPreferences, open: openFile } = FakeEngine.latest;
    expect(setPreferences.mock.invocationCallOrder.at(-1)).toBeLessThan(
      openFile.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('remembers the flow separately for vertical books', async () => {
    const close = await openAndWait();
    show('ltr');
    await store().setReadingFlow('scrolled');
    expect(store().layout?.flow).toBe('scrolled');
    expect(services.saveSetting.mock.calls).toEqual([['readingFlow', 'scrolled']]);

    show('vertical-rl');
    expect(store().layout?.flow).toBe('paginated');
    await store().setReadingFlow('scrolled');
    expect(store().layout).toMatchObject({ flow: 'scrolled', shown: 'ltr' });
    expect(services.saveSetting).toHaveBeenLastCalledWith('verticalReadingFlow', 'scrolled');

    // A closed book must not react to settings any more.
    const { setPreferences } = FakeEngine.latest;
    close();
    setPreferences.mockClear();
    await useSettingsStore.getState().change('readingFlow', 'paginated');
    expect(setPreferences).not.toHaveBeenCalled();
  });

  it('changes the writing mode of the open book only', async () => {
    await openAndWait();
    show('ltr');
    await store().setWritingMode('vertical-rl');
    expect(store().book?.writingMode).toBe('vertical-rl');
    expect(store().layout).toMatchObject({ detected: 'ltr', chosen: 'vertical-rl' });
    expect(services.saveWritingMode.mock.calls).toEqual([['b', 'vertical-rl']]);
    expect(services.saveSetting).not.toHaveBeenCalled();
  });

  it('goes back to the previous writing mode if the new one cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await openAndWait();
    show('ltr');
    services.saveWritingMode.mockRejectedValueOnce(new Error('disk full'));
    const failing = store().setWritingMode('rtl');
    expect(store().layout?.shown).toBe('rtl');
    await failing;
    expect(store()).toMatchObject({ book: { writingMode: 'auto' }, writingModeUnsaved: true });
    expect(store().layout?.shown).toBe('ltr');

    await store().setWritingMode('rtl');
    expect(store()).toMatchObject({ book: { writingMode: 'rtl' }, writingModeUnsaved: false });

    // A newer choice stays.
    services.saveWritingMode.mockRejectedValueOnce(new Error('disk full'));
    await Promise.all([store().setWritingMode('ltr'), store().setWritingMode('vertical-rl')]);
    expect(store().book?.writingMode).toBe('vertical-rl');
  });

  describe('and the look of the pages', () => {
    /** What the engine has been told so far. */
    const look = () =>
      FakeEngine.latest.setStyles.mock.calls.reduce<Partial<BookStyles>>(
        (styles, [changes]) => ({ ...styles, ...changes }),
        {},
      );
    const settings = () => useSettingsStore.getState();

    it('passes new styles on to the open book', async () => {
      const close = await openAndWait();
      show('ltr');
      expect(look().paint).toContain('background: #faf8f4');
      await settings().change('theme', 'oled');
      expect(look().paint).toContain('background: #000000');
      await settings().change('furigana', 'dim');
      expect(look().paint).toContain('rt { opacity: 0.45');
      settings().adjustPreset('epub:horizontal', { fontSize: 23, marginSide: 40 });
      expect(look().layout).toContain('font-size: 23px');
      expect(look().margins).toEqual({ top: 16, bottom: 0, side: 40 });

      const { setStyles } = FakeEngine.latest;
      close();
      setStyles.mockClear();
      await settings().change('theme', 'sepia');
      expect(setStyles).not.toHaveBeenCalled();
    });

    it('uses the preset for the direction of the book', async () => {
      const vertical = { ...DEFAULT_PRESETS['epub:vertical-rl'], fontSize: 31 };
      settings().hydrate({ ...DEFAULT_APP_SETTINGS, 'preset:epub:vertical-rl': vertical });
      await openAndWait();
      show('ltr');
      expect(look().layout).toContain('font-size: 16px');
      settings().adjustPreset('epub:horizontal', { fontSize: 26 });
      show('vertical-rl');
      expect(look().layout).toContain('font-size: 31px');
      // Also while scrolling shows it in horizontal lines.
      await store().setReadingFlow('scrolled');
      expect(store().layout?.shown).toBe('ltr');
      expect(look().layout).toContain('font-size: 31px');
      expect(settings()['preset:epub:horizontal'].fontSize).toBe(26);
    });

    it('has all fonts ready before the first page, and until the book is closed', async () => {
      const font = {
        id: 'a',
        displayName: 'A',
        filePath: 'fonts/a.ttf',
        format: 'ttf',
        isVariable: false,
        addedAt: 1,
      } as const;
      settings().hydrate({ ...DEFAULT_APP_SETTINGS, customFonts: [font] });
      const close = await openAndWait();
      const { setStyles, open: openFile } = FakeEngine.latest;
      const fontCall = setStyles.mock.calls.findIndex(([changes]) => changes.fontFaces);
      expect(setStyles.mock.invocationCallOrder[fontCall]).toBeLessThan(
        openFile.mock.invocationCallOrder[0] ?? 0,
      );
      expect(look().fontFaces).toBe('fonts: a');

      useSettingsStore.setState({ customFonts: [font, { ...font, id: 'b' }] });
      await vi.waitFor(() => expect(look().fontFaces).toBe('fonts: a,b'));
      expect(store().fontFaces).toBe('fonts: a,b');
      close();
      expect(services.closeFonts).toHaveBeenCalledTimes(1);
      expect(store().fontFaces).toBe('');
    });
  });
});

describe('controls', () => {
  it('are hidden at first, toggled in the middle and hidden by page turns', () => {
    open();
    const { tap, next, prev } = FakeEngine.latest;
    const hud = () => useReaderStore.getState().hudVisible;
    expect(hud()).toBe(false);
    // The book starts 100 px from the left edge of the window and is 400 px wide.
    tap({ clientX: 300, clientY: 0 });
    expect(hud()).toBe(true);
    tap({ clientX: 300, clientY: 0 });
    expect(hud()).toBe(false);

    tap({ clientX: 300, clientY: 0 });
    tap({ clientX: 490, clientY: 0 });
    expect(hud()).toBe(false);
    expect(next).toHaveBeenCalledTimes(1);
    tap({ clientX: 110, clientY: 0 });
    expect(prev).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['ltr', 'paginated', 'right'],
    ['rtl', 'paginated', 'left'],
    ['vertical-rl', 'paginated', 'left'],
    ['ltr', 'scrolled', 'right'],
    // Scrolling shows vertical books in horizontal lines.
    ['vertical-rl', 'scrolled', 'right'],
  ] as const)('move through a %s book (%s) towards the %s', (detected, flow, forward) => {
    open();
    const { tap, layout, next, prev } = FakeEngine.latest;
    layout(resolveReadingLayout({ flow, verticalFlow: flow, writingMode: 'auto' }, detected));
    const back = forward === 'left' ? 'right' : 'left';
    const tapSide = (side: string) => tap({ clientX: side === 'left' ? 110 : 490, clientY: 0 });
    const pressArrow = (side: string) => press(side === 'left' ? 'ArrowLeft' : 'ArrowRight');

    tapSide(forward);
    pressArrow(forward);
    expect([next, prev].map(({ mock }) => mock.calls.length)).toEqual([2, 0]);
    tapSide(back);
    pressArrow(back);
    expect([next, prev].map(({ mock }) => mock.calls.length)).toEqual([2, 2]);
    expect(useReaderStore.getState().hudVisible).toBe(false);
  });

  it('follow the zones that the reader has chosen, also above and below', () => {
    const custom = { left: 'none', center: 'none', right: 'hud', top: 'prev', bottom: 'next' };
    const tapZones = { preset: 'custom', custom } as const;
    useSettingsStore.setState({ tapZones } as Pick<typeof DEFAULT_APP_SETTINGS, 'tapZones'>);
    open();
    const { tap, layout, next, prev } = FakeEngine.latest;
    const counts = () => [next, prev].map(({ mock }) => mock.calls.length);
    // The book is 800 px high.
    tap({ clientX: 300, clientY: 10 });
    expect(counts()).toEqual([0, 1]);
    tap({ clientX: 300, clientY: 790 });
    expect(counts()).toEqual([1, 1]);
    tap({ clientX: 300, clientY: 400 });
    tap({ clientX: 110, clientY: 400 });
    expect(counts()).toEqual([1, 1]);
    expect(useReaderStore.getState().hudVisible).toBe(false);

    // The two sides change places where pages run from right to left.
    const flow = 'paginated';
    layout(resolveReadingLayout({ flow, verticalFlow: flow, writingMode: 'auto' }, 'vertical-rl'));
    tap({ clientX: 490, clientY: 400 });
    expect(useReaderStore.getState().hudVisible).toBe(false);
    tap({ clientX: 110, clientY: 400 });
    expect(useReaderStore.getState().hudVisible).toBe(true);
  });

  it('turns pages with plain arrow keys only', () => {
    open();
    expect(press('ArrowRight')).toBe(true);
    expect(press('ArrowLeft')).toBe(true);
    expect(press('a')).toBe(false);
    expect(press('ArrowLeft', { altKey: true })).toBe(false);
    expect(press('ArrowRight', { shiftKey: true })).toBe(false);
    expect(press('ArrowRight', {}, document.createElement('input'))).toBe(false);
    expect(FakeEngine.latest.next).toHaveBeenCalledTimes(1);
    expect(FakeEngine.latest.prev).toHaveBeenCalledTimes(1);
  });

  it('opens web and mail links only', () => {
    open();
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    const links = [
      'javascript:alert(1)',
      ' javascript:x',
      'file:///etc/passwd',
      'data:text/html,x',
    ];
    for (const href of links) FakeEngine.latest.link(href);
    expect(openWindow).not.toHaveBeenCalled();
    FakeEngine.latest.link('https://example.com/');
    FakeEngine.latest.link('mailto:a@example.com');
    expect(openWindow).toHaveBeenCalledTimes(2);
  });
});

describe('images in a book', () => {
  const image: ImageFile = { bytes: new Uint8Array(3), filename: 'a.png', mimeType: 'image/png' };
  const ui = () => useUiStore.getState();

  beforeEach(() => {
    window.history.replaceState(null, '', '#/read/b');
    useUiStore.setState({ panel: null, lightbox: null, toast: null });
  });

  it('open on the whole screen without touching the page or the controls', async () => {
    open();
    FakeEngine.latest.activateImage(Promise.resolve(image));
    await vi.waitFor(() => expect(ui().lightbox).toBe(image));
    expect(ui().panel).toEqual({ kind: 'lightbox' });
    expect(useReaderStore.getState().hudVisible).toBe(false);
    expect(FakeEngine.latest.next).not.toHaveBeenCalled();
    expect(FakeEngine.latest.prev).not.toHaveBeenCalled();
  });

  it('say so when they cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open();
    FakeEngine.latest.activateImage(Promise.reject(new Error('lost.png is missing')));
    await vi.waitFor(() => expect(ui().toast?.message).toBe('Couldn’t open the image.'));
    expect(ui().lightbox).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('do not appear any more after the book was closed', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const close = open();
    const { activateImage } = FakeEngine.latest;
    close();
    activateImage(Promise.resolve(image));
    activateImage(Promise.reject(new Error('closed')));
    await new Promise((resolve) => setTimeout(resolve));
    expect(ui()).toMatchObject({ lightbox: null, panel: null, toast: null });
    expect(log).not.toHaveBeenCalled();
  });
});

describe('annotations', () => {
  const reader = () => useReaderStore.getState();
  const store = () => useAnnotationStore.getState();
  const ui = () => useUiStore.getState();
  const highlight = (id: string, chapterIndex: number, changes: Partial<Highlight> = {}) => ({
    id,
    bookId: 'b',
    cfiRange: `epubcfi(/6/${(chapterIndex + 1) * 2}!/4,/2/1:0,/2/1:9)`,
    chapterIndex,
    chapterTitle: `Chapter ${chapterIndex + 1}`,
    selectedText: `Passage ${id}`,
    color: 'amber' as const,
    note: '',
    createdAt: 1,
    updatedAt: 1,
    ...changes,
  });
  const selection: TextSelection = {
    text: 'Rain ran down the window',
    cfiRange: 'epubcfi(/6/4!/4,/4/1:0,/4/1:24)',
    chapterIndex: 1,
    charOffset: 120,
    chapterTitle: 'Chapter 2',
    rect: { left: 20, top: 300, right: 300, bottom: 340 },
    canHighlight: true,
    context: null,
  };
  const closing = async (close: () => void) => {
    const arrived = new Promise((resolve) => {
      window.addEventListener('popstate', resolve, { once: true });
    });
    close();
    await arrived;
  };
  let close: () => void;

  async function start(): Promise<FakeEngine> {
    close = open();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    return FakeEngine.latest;
  }

  beforeEach(() => {
    window.history.replaceState(null, '', '#/read/b');
    useUiStore.setState({ panel: null, lightbox: null, toast: null, returnStack: [] });
    // Like the engine, only one after the other.
    services.close.mockResolvedValue();
  });
  afterEach(() => close());

  it('reach the engine when the book opens, and only changes do afterwards', async () => {
    annotations.listHighlights.mockResolvedValue([highlight('a', 0), highlight('b', 2)]);
    const engine = await start();
    await vi.waitFor(() => expect(engine.addHighlight).toHaveBeenCalledTimes(2));

    await store().changeHighlight('a', { color: 'blue' });
    expect(engine.updateHighlight.mock.calls).toEqual([[expect.objectContaining({ id: 'a' })]]);
    // Notes are not drawn.
    await store().changeHighlight('a', { note: 'Why?' });
    expect(engine.updateHighlight).toHaveBeenCalledTimes(1);
    expect(store().highlights[0]).toMatchObject({ color: 'blue', note: 'Why?' });

    await store().removeHighlight('b');
    expect(engine.removeHighlight.mock.calls).toEqual([['b']]);
    ui().toast?.action?.run();
    await vi.waitFor(() => expect(engine.addHighlight).toHaveBeenCalledTimes(3));
    expect(store().highlights.map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('come back with the note that was typed right before deleting', async () => {
    annotations.listHighlights.mockResolvedValue([highlight('a', 0)]);
    await start();
    await vi.waitFor(() => expect(store().highlights).toHaveLength(1));
    // Closing the editor saves the note once more, when the highlight is already gone.
    void store().changeHighlight('a', { note: 'Why?' });
    void store().removeHighlight('a');
    await store().changeHighlight('a', { note: 'Why?' });
    expect(annotations.updateHighlight).toHaveBeenCalledTimes(1);
    expect(store().highlights).toEqual([]);
    ui().toast?.action?.run();
    await vi.waitFor(() => expect(store().highlights).toMatchObject([{ id: 'a', note: 'Why?' }]));
  });

  it('are kept apart from the ones of the next book', async () => {
    annotations.listHighlights.mockResolvedValue([highlight('a', 0)]);
    await start();
    await vi.waitFor(() => expect(store().highlights).toHaveLength(1));
    close();
    expect(store()).toMatchObject({ bookId: null, highlights: [], bookmarks: [] });
  });

  it('selected text opens a menu, and one tap highlights it', async () => {
    const engine = await start();
    engine.select(selection);
    expect(ui().panel).toEqual({ kind: 'selection' });
    await closing(() => void store().highlightSelection('green'));
    expect(annotations.createHighlight).toHaveBeenCalledWith(
      expect.objectContaining({ bookId: 'b', selectedText: selection.text, color: 'green' }),
    );
    expect(engine.addHighlight).toHaveBeenCalledTimes(1);
    expect(engine.clearSelection).toHaveBeenCalledTimes(1);
    expect(ui().panel).toBeNull();

    // The same text once more only gets another colour.
    engine.select(selection);
    await closing(() => void store().highlightSelection('pink'));
    expect(annotations.createHighlight).toHaveBeenCalledTimes(1);
    expect(store().highlights).toMatchObject([{ id: 'new', color: 'pink' }]);
  });

  it('a note opens in the place of the menu, in the last colour', async () => {
    const engine = await start();
    useAnnotationStore.setState({ lastColor: 'purple' });
    engine.select(selection);
    const { length } = window.history;
    await store().annotateSelection();
    expect(ui().panel).toEqual({
      kind: 'highlight',
      id: 'new',
      anchor: selection.rect,
      startsWithNote: true,
    });
    expect(window.history.length).toBe(length);
    expect(store()).toMatchObject({ selection: null, highlights: [{ color: 'purple' }] });
    await closing(() => ui().closePanel());
  });

  it('keep the menu open if a highlight cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const engine = await start();
    engine.select(selection);
    annotations.createHighlight.mockRejectedValueOnce(new Error('disk full'));
    await store().highlightSelection('blue');
    expect(ui().toast?.message).toBe('Couldn’t save the highlight.');
    expect(ui().panel).toEqual({ kind: 'selection' });
    expect(engine.addHighlight).not.toHaveBeenCalled();
    await closing(() => engine.select(null));
    expect(ui().panel).toBeNull();
  });

  it('the first tap only closes the menu or the editor', async () => {
    const engine = await start();
    engine.activateHighlight({ id: 'a', rect: selection.rect });
    expect(ui().panel).toMatchObject({ kind: 'highlight', id: 'a', startsWithNote: false });
    await closing(() => engine.tap({ clientX: 490, clientY: 0 }));
    expect(engine.next).not.toHaveBeenCalled();
    expect(reader().hudVisible).toBe(false);
    engine.tap({ clientX: 490, clientY: 0 });
    expect(engine.next).toHaveBeenCalledTimes(1);
  });

  it('Escape closes the menu, but not while a Japanese word is typed', async () => {
    const engine = await start();
    engine.select(selection);
    press('Escape', { isComposing: true });
    expect(ui().panel).toEqual({ kind: 'selection' });
    await closing(() => expect(press('Escape')).toBe(true));
    expect(ui().panel).toBeNull();
    expect(press('Escape')).toBe(false);
  });

  it('turning the page closes the editor, but a new layout does not', async () => {
    const engine = await start();
    engine.activateHighlight({ id: 'a', rect: selection.rect });
    engine.relocate(position('layout', 20));
    expect(ui().panel).not.toBeNull();
    await closing(() => engine.relocate(position('navigation', 21)));
    expect(ui().panel).toBeNull();
  });

  it('a bookmark is saved at once, and then belongs to its page', async () => {
    const engine = await start();
    engine.relocate(position('open', 40));
    engine.visibleCfi = 'cfi-40';
    await reader().bookmarkPage();
    expect(annotations.createBookmark.mock.calls).toEqual([
      [
        {
          bookId: 'b',
          locationCfi: 'cfi-40',
          chapterTitle: 'Chapter 3',
          excerpt: 'How the page begins',
        },
      ],
    ]);
    expect(reader().pageBookmarkId).toBe('new');
    expect(ui().panel).toEqual({ kind: 'bookmark', id: 'new' });

    // Reading on needs no extra tap.
    await closing(() => engine.tap({ clientX: 490, clientY: 0 }));
    expect(engine.next).toHaveBeenCalledTimes(1);
    await reader().bookmarkPage();
    expect(annotations.createBookmark).toHaveBeenCalledTimes(1);
    expect(ui().panel).toEqual({ kind: 'bookmark', id: 'new' });

    engine.visibleCfi = '';
    await closing(() => engine.relocate(position('navigation', 45)));
    expect(reader().pageBookmarkId).toBeNull();
  });

  describe('and jumps', () => {
    const jumpWorks = (engine: FakeEngine) =>
      engine.goTo.mockImplementation((target) => {
        const percent = typeof target === 'string' ? Number(target.slice(4)) : 0;
        engine.relocate(position('navigation', percent));
        return Promise.resolve();
      });

    it('can be undone one by one', async () => {
      const engine = await start();
      jumpWorks(engine);
      engine.relocate(position('open', 10));
      await reader().jumpTo('cfi-60');
      await reader().jumpTo('cfi-80');
      expect(ui().returnStack).toMatchObject([
        { bookId: 'b', locationCfi: 'cfi-10', label: 'Ch. 3' },
        { bookId: 'b', locationCfi: 'cfi-60' },
      ]);
      await reader().returnFromJump();
      expect(reader().position?.cfi).toBe('cfi-60');
      await reader().returnFromJump();
      expect(reader().position?.cfi).toBe('cfi-10');
      expect(ui().returnStack).toEqual([]);
      await reader().returnFromJump();
      expect(engine.goTo).toHaveBeenCalledTimes(4);
    });

    it('leave nothing to return to if they led nowhere', async () => {
      const engine = await start();
      engine.relocate(position('open', 10));
      await reader().jumpTo('missing.xhtml');
      expect(ui().returnStack).toEqual([]);
    });

    it('look up what is selected, and otherwise what is on the page', async () => {
      const engine = await start();
      engine.relocate(position('open', 10));
      reader().lookUp('search');
      expect(ui().panel).toEqual({ kind: 'search' });
      const onPage = { chapterIndex: 2, chapterTitle: 'Chapter 3', charOffset: 100 };
      expect(useSearchStore.getState()).toMatchObject({ term: '', askedFrom: onPage });
      await closing(() => ui().closePanel());

      engine.select({ ...selection, text: ' “Veldora,' });
      reader().lookUp('first-mention');
      expect(ui().panel).toEqual({ kind: 'first-mention' });
      expect(useSearchStore.getState()).toMatchObject({
        term: 'Veldora',
        // Without the quotation mark.
        askedFrom: { chapterIndex: 1, chapterTitle: 'Chapter 2', charOffset: 121 },
      });
      await closing(() => ui().closePanel());
    });
  });

  describe('and a look into another book', () => {
    const mention = { chapterIndex: 0, charOffset: 30, length: 7 };
    const bookOf = (id: string) => ({
      id,
      title: `Book ${id}`,
      filePath: `books/${id}.epub`,
      format: 'epub',
      seriesId: null,
      seriesIndex: null,
      writingMode: 'auto',
    });
    /** What the page does when the address changes. */
    const follow = async () => {
      close();
      const { route } = ui();
      if (route.page !== 'reader') throw new Error('No book');
      close = open(route.bookId);
      await vi.waitFor(() => expect(phase()).toBe('reading'));
      return FakeEngine.latest;
    };

    beforeEach(() => {
      services.getBookById.mockImplementation((id: string) => Promise.resolve(bookOf(id)));
      useUiStore.setState({ route: { page: 'reader', bookId: 'b' } });
    });

    const jumpAway = async () => {
      const engine = await start();
      engine.relocate(position('navigation', 43));
      vi.clearAllMocks();
      await reader().jumpToBook('earlier', mention);
      expect(ui().route).toEqual({ page: 'reader', bookId: 'earlier' });
      return follow();
    };

    it('leads to the exact place, and back again', async () => {
      const earlier = await jumpAway();
      expect(earlier.open.mock.calls[0]?.[2]).toEqual(mention);
      expect(ui().arrival).toBeNull();
      expect(ui().returnStack).toMatchObject([
        { bookId: 'b', bookTitle: 'Book b', locationCfi: 'cfi-43', label: 'Ch. 3' },
      ]);
      await reader().returnFromJump();
      expect(ui()).toMatchObject({ route: { page: 'reader', bookId: 'b' }, returnStack: [] });
      const back = await follow();
      expect(back.open.mock.calls[0]?.[2]).toBe('cfi-43');
      // Now it is about the book that is being read, as before.
      back.relocate(position('navigation', 44));
      expect(services.schedule).toHaveBeenCalledTimes(1);
      expect(services.markOpened.mock.calls).toEqual([['b']]);
    });

    it('does not change how far that book was read', async () => {
      const earlier = await jumpAway();
      earlier.relocate(position('open', 1));
      earlier.relocate(position('navigation', 2));
      await reader().jumpTo('cfi-3');
      earlier.relocate(position('navigation', 5));
      expect(services.schedule).not.toHaveBeenCalled();
      expect(services.markOpened).not.toHaveBeenCalled();
    });

    it('is not over before the reader says so', async () => {
      const earlier = await jumpAway();
      earlier.relocate(position('open', 1));
      reader().stayHere();
      expect(ui().returnStack).toEqual([]);
      expect(services.markOpened.mock.calls).toEqual([['earlier']]);
      expect(services.schedule.mock.calls).toMatchObject([[{ locationCfi: 'cfi-1' }]]);
      earlier.relocate(position('navigation', 2));
      expect(services.schedule).toHaveBeenCalledTimes(2);
    });

    it('survives that React opens every book twice during development', async () => {
      const engine = await start();
      engine.relocate(position('navigation', 43));
      await reader().jumpToBook('earlier', mention);
      close();
      open('earlier')();
      const earlier = await follow();
      expect(earlier.open.mock.calls[0]?.[2]).toEqual(mention);
      expect(ui().returnStack).toHaveLength(1);
    });

    it('is no jump to another book if it is the open one', async () => {
      const engine = await start();
      await reader().jumpToBook('b', mention);
      expect(engine.goTo.mock.calls).toEqual([[mention]]);
      expect(ui().arrival).toBeNull();
    });
  });
});

describe('other devices', () => {
  const ui = () => useUiStore.getState();
  const NEWER = { cfi: 'cfi-70', percent: 70, pageIndex: null };
  /** Opens the book, while the server still thinks about its answer. */
  const start = async () => {
    let answer!: (position: ExchangedPosition | null) => void;
    jellyfin.receiveNewerPosition.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const close = open();
    // Reading can start without it.
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    const engine = FakeEngine.latest;
    engine.relocate(position('open', 40));
    engine.resume.mockImplementation(() => {
      engine.relocate(position('navigation', 70));
      return Promise.resolve();
    });
    const settle = async (newer: ExchangedPosition | null) => {
      answer(newer);
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    return { engine, settle, close };
  };
  beforeEach(() => useUiStore.setState({ toast: null, returnStack: [], arrival: null }));

  it('decide where to go on, but there is a way back', async () => {
    const { engine, settle, close } = await start();
    await settle(NEWER);
    expect(engine.resume.mock.calls).toEqual([['cfi-70', 0.7]]);
    expect(ui().toast?.message).toBe('Moved to where you stopped on another device.');
    expect(ui().returnStack).toMatchObject([{ bookId: 'b', locationCfi: 'cfi-40' }]);
    close();
  });

  it('say nothing if the reader is there already, or has nothing to say', async () => {
    const { engine, settle, close } = await start();
    engine.resume.mockResolvedValue();
    await settle({ ...NEWER, cfi: 'cfi-40', percent: 40 });
    expect(ui()).toMatchObject({ toast: null, returnStack: [] });
    close();
    const second = await start();
    await second.settle(null);
    expect(second.engine.resume).not.toHaveBeenCalled();
    second.close();
  });

  it('never move the page of somebody who is reading', async () => {
    const { engine, settle, close } = await start();
    engine.relocate(position('navigation', 41));
    await settle(NEWER);
    expect(engine.resume).not.toHaveBeenCalled();
    close();

    const second = await start();
    second.close();
    await second.settle(NEWER);
    expect(second.engine.resume).not.toHaveBeenCalled();
    expect(ui().toast).toBeNull();
  });

  it('are not asked if the reader has come for a certain place', async () => {
    useUiStore.setState({ arrival: { bookId: 'b', target: 'cfi-7' } });
    const close = open();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    // The percentage belongs to the saved place, not to this one.
    expect(FakeEngine.latest.open.mock.calls[0]?.slice(2)).toEqual(['cfi-7', 0]);
    expect(jellyfin.receiveNewerPosition).not.toHaveBeenCalled();
    close();
  });

  it('hear about it when the book is finished or closed', async () => {
    const { settle, close } = await start();
    await settle(null);
    const [, , onFinished] = vi.mocked(ProgressSaver).mock.lastCall ?? [];
    expect(jellyfin.bookFinished).not.toHaveBeenCalled();
    onFinished?.();
    expect(jellyfin.bookFinished.mock.calls).toEqual([['b']]);

    let finishSaving = () => {};
    services.close.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSaving = () => resolve();
      }),
    );
    close();
    await new Promise((resolve) => setTimeout(resolve, 5));
    // The last page has to be saved first.
    expect(jellyfin.syncAfterReading).not.toHaveBeenCalled();
    finishSaving();
    await vi.waitFor(() => expect(jellyfin.syncAfterReading.mock.calls).toEqual([['b']]));
  });
});

describe('the reading time', () => {
  it('is measured once the book is there, and stored when it is closed', async () => {
    const close = open();
    expect(session.start).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    expect(session.start).toHaveBeenCalled();

    const { relocate, tap, select } = FakeEngine.latest;
    const signsOfLife = (action: () => void) => {
      session.noteActivity.mockClear();
      action();
      return session.noteActivity.mock.calls.length;
    };
    expect(signsOfLife(() => relocate(position('navigation', 45)))).toBeGreaterThan(0);
    expect(signsOfLife(() => tap({ clientX: 300, clientY: 400 }))).toBeGreaterThan(0);
    expect(signsOfLife(() => select(null))).toBeGreaterThan(0);
    // Nobody has done that. The window may just have become smaller.
    expect(signsOfLife(() => relocate(position('layout', 45)))).toBe(0);

    close();
    expect(session.close).toHaveBeenCalledTimes(1);
  });

  it('does not count a look into another volume, unless the reader stays there', async () => {
    const spot: ReturnSpot = {
      bookId: 'other',
      bookTitle: 'Other',
      format: 'epub',
      locationCfi: 'cfi-1',
      scrollFraction: 0.1,
      label: 'Ch. 1',
    };
    useUiStore.setState({ returnStack: [spot], arrival: { bookId: 'b', target: 'cfi-7' } });
    const close = open();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    FakeEngine.latest.relocate(position('open', 7));
    expect(session.start).not.toHaveBeenCalled();
    useReaderStore.getState().stayHere();
    expect(session.start).toHaveBeenCalledTimes(1);
    close();
    useUiStore.setState({ returnStack: [], arrival: null });
  });
});

describe('kanji hints', () => {
  const hints = () => useHintStore.getState();
  const ui = () => useUiStore.getState();
  const SENTENCE = '学校へ行く。';
  /** A character of the sentence, which starts 100 characters into the chapter. */
  const wordAt = (offset: number, changes: { isKanji?: boolean; isAnnotated?: boolean } = {}) => ({
    context: {
      sentence: SENTENCE,
      offsetInSentence: offset,
      endInSentence: offset + 1,
      chapterIndex: 2,
      sentenceOffset: 100,
    },
    isKanji: true,
    isAnnotated: false,
    ...changes,
  });
  const word = (surface: string, readingHiragana: string) => {
    const startInSentence = SENTENCE.indexOf(surface);
    const endInSentence = startInSentence + surface.length;
    const rest = { baseForm: surface, pos: '動詞' };
    return { surface, readingHiragana, startInSentence, endInSentence, ...rest };
  };
  const GO = word('行く', 'いく');
  const found = {
    state: 'found',
    parts: [
      { text: '行', reading: 'い' },
      { text: 'く', reading: null },
    ],
  };
  /** Lets the browser arrive at the page before the panel. */
  const arrival = () => new Promise((resolve) => setTimeout(resolve, 20));
  let close: () => void;
  let engine: FakeEngine;
  const passOn = vi.fn();
  const tap = (...words: ReturnType<typeof wordAt>[]) => engine.tapKanji({ words, passOn });

  beforeEach(async () => {
    window.history.replaceState(null, '', '#/read/b');
    useUiStore.setState({ panel: null, lightbox: null, toast: null, returnStack: [] });
    japanese.warmUp.mockResolvedValue();
    japanese.getKanjiHint.mockResolvedValue(GO);
    close = open();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    engine = FakeEngine.latest;
    useReaderStore.setState({ hudVisible: false });
  });
  afterEach(async () => {
    ui().closePanel();
    await arrival();
    close();
  });

  it('are off in every book, and load nothing until they are wanted', async () => {
    expect(hints()).toMatchObject({ isTapMode: false, shown: null });
    expect(japanese.warmUp).not.toHaveBeenCalled();

    hints().setTapMode(true);
    expect(engine.setKanjiTapMode.mock.calls).toEqual([[true]]);
    expect(japanese.warmUp).toHaveBeenCalledTimes(1);
    expect(hints().isTapMode).toBe(true);

    close();
    expect(japanese.dispose).toHaveBeenCalledTimes(1);
    close = open('c');
    expect(hints().isTapMode).toBe(false);
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    expect(FakeEngine.latest.setKanjiTapMode).not.toHaveBeenCalled();
  });

  it('turn themselves off if there is no dictionary', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    japanese.warmUp.mockRejectedValue(new Error('No dictionary'));
    hints().setTapMode(true);
    await vi.waitFor(() => expect(hints().isTapMode).toBe(false));
    expect(engine.setKanjiTapMode).toHaveBeenLastCalledWith(false);
    expect(ui().toast?.message).toMatch(/dictionary/);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it('wait next to the kanji, and then belong to the whole word', async () => {
    tap(wordAt(3));
    expect(ui().panel).toEqual({ kind: 'kanji-hint' });
    expect(hints().shown?.state).toBe('loading');
    expect(engine.followPassage.mock.calls[0]?.[0]).toEqual({
      chapterIndex: 2,
      charOffset: 103,
      length: 1,
    });
    await vi.waitFor(() => expect(hints().shown).toMatchObject(found));
    expect(engine.followPassage.mock.lastCall?.[0]).toEqual({
      chapterIndex: 2,
      charOffset: 103,
      length: 2,
    });
    expect(passOn).not.toHaveBeenCalled();
  });

  it('say so if a word is unknown', async () => {
    japanese.getKanjiHint.mockResolvedValue(null);
    tap(wordAt(3));
    await vi.waitFor(() => expect(hints().shown?.state).toBe('unknown'));
  });

  it.each([
    ['a tap somewhere else', () => engine.tap({ clientX: 480, clientY: 0 })],
    ['a tap on the same word', () => tap(wordAt(4, { isKanji: false }))],
    ['turning the page', () => engine.relocate(position('navigation', 50))],
    ['text that moves', () => engine.leavePassage?.()],
    [
      'Escape',
      () => useReaderStore.getState().handleKey(new KeyboardEvent('keydown', { key: 'Escape' })),
    ],
    ['Back', () => window.history.back()],
    ['turning the mode off', () => hints().setTapMode(false)],
  ])('go away with %s', async (_, act) => {
    tap(wordAt(3));
    await vi.waitFor(() => expect(hints().shown).toMatchObject(found));
    act();
    await vi.waitFor(() => expect(ui().panel).toBeNull());
    expect(hints().shown).toBeNull();
    expect(engine.unfollowPassage).toHaveBeenCalled();
    // The tap did nothing else.
    expect(engine.next).not.toHaveBeenCalled();
    expect(passOn).not.toHaveBeenCalled();
  });

  it('never appear late', async () => {
    let answer!: (hint: object) => void;
    japanese.getKanjiHint.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    tap(wordAt(3));
    window.history.back();
    await vi.waitFor(() => expect(ui().panel).toBeNull());
    answer(GO);
    await arrival();
    expect(hints().shown).toBeNull();
    expect(ui().panel).toBeNull();
  });

  it('follow the last tap', async () => {
    let answer!: (hint: object) => void;
    japanese.getKanjiHint.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    tap(wordAt(0));
    tap(wordAt(3));
    await vi.waitFor(() => expect(hints().shown).toMatchObject(found));
    answer(word('学校', 'がっこう'));
    await arrival();
    expect(hints().shown).toMatchObject(found);
  });

  it('leave words alone that already have a reading, but close the open one', async () => {
    tap(wordAt(0, { isAnnotated: true }));
    expect(ui().panel).toBeNull();
    expect(japanese.getKanjiHint).not.toHaveBeenCalled();

    tap(wordAt(3));
    await vi.waitFor(() => expect(hints().shown).toMatchObject(found));
    tap(wordAt(0, { isAnnotated: true }));
    expect(ui().panel).toBeNull();
    expect(hints().shown).toBeNull();
    await arrival();

    // The ending of such a word.
    tap(wordAt(4, { isKanji: false, isAnnotated: true }));
    await arrival();
    expect(ui().panel).toBeNull();
    expect(passOn).not.toHaveBeenCalled();
  });

  it('take a tap on kana for a normal one, unless it belongs to a word with kanji', async () => {
    tap(wordAt(4, { isKanji: false }));
    // Nobody knows yet, so nothing is shown.
    expect(ui().panel).toBeNull();
    await vi.waitFor(() => expect(hints().shown).toMatchObject(found));
    ui().closePanel();
    await arrival();

    japanese.getKanjiHint.mockResolvedValueOnce(null);
    tap(wordAt(2, { isKanji: false }));
    await vi.waitFor(() => expect(passOn).toHaveBeenCalledTimes(1));
    expect(ui().panel).toBeNull();

    // The finger was closer to a particle than to the kanji.
    japanese.getKanjiHint.mockResolvedValueOnce(null);
    tap(wordAt(2, { isKanji: false }), wordAt(3));
    await vi.waitFor(() => expect(hints().shown).toMatchObject(found));
    expect(passOn).toHaveBeenCalledTimes(1);
  });

  it('wait until the controls are out of the way', async () => {
    useReaderStore.setState({ hudVisible: true });
    tap(wordAt(3));
    expect(useReaderStore.getState().hudVisible).toBe(false);
    expect(ui().panel).toBeNull();
    expect(japanese.getKanjiHint).not.toHaveBeenCalled();
    tap(wordAt(3));
    await vi.waitFor(() => expect(hints().shown).toMatchObject(found));
  });

  it('take the place of the menu for the selected text', async () => {
    const { context } = wordAt(3);
    engine.select({
      text: '行',
      cfiRange: 'cfi',
      chapterIndex: 2,
      charOffset: 103,
      chapterTitle: '',
      rect: { left: 0, top: 0, right: 20, bottom: 20 },
      canHighlight: true,
      context,
    });
    expect(ui().panel).toEqual({ kind: 'selection' });
    await hints().showSelected(context);
    expect(ui().panel).toEqual({ kind: 'kanji-hint' });
    expect(hints().shown).toMatchObject(found);
    expect(engine.clearSelection).toHaveBeenCalledTimes(1);
  });

  it('report a failure once', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    japanese.getKanjiHint.mockRejectedValue(new Error('Crashed'));
    tap(wordAt(3));
    await vi.waitFor(() => expect(ui().toast?.message).toMatch(/reading/));
    expect(ui().panel).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);

    // Nobody is waiting any more when the book is closed.
    useUiStore.setState({ toast: null });
    await arrival();
    tap(wordAt(3));
    close();
    await arrival();
    expect(ui().toast).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
