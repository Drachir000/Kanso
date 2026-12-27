// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RelocateEvent } from '@/engines/epub/foliate-wrapper';
import type * as LibraryService from '@/services/library-service';
import type { ProgressUpdate } from '@/services/progress-service';
import { useReaderStore } from '@/store/reader-store';

/** Replaces the engine. Tests emit its events by hand. */
class FakeEngine {
  static latest: FakeEngine;
  relocate!: (event: RelocateEvent) => void;
  tap!: (point: { clientX: number; clientY: number }) => void;
  link!: (href: string) => void;
  open = vi.fn<(bytes: Uint8Array, name: string, cfi?: string) => Promise<void>>();
  next = vi.fn(() => Promise.resolve());
  prev = vi.fn(() => Promise.resolve());
  destroy = vi.fn();
  setStyles = vi.fn();
  onKeydown = vi.fn();
  getToc = () => [];
  constructor() {
    FakeEngine.latest = this;
    this.open.mockResolvedValue();
  }
  onRelocate(listener: FakeEngine['relocate']) {
    this.relocate = listener;
  }
  onTap(listener: FakeEngine['tap']) {
    this.tap = listener;
  }
  onExternalLink(listener: FakeEngine['link']) {
    this.link = listener;
  }
}

const services = vi.hoisted(() => ({
  getBookById: vi.fn(),
  getProgress: vi.fn(),
  markOpened: vi.fn(() => Promise.resolve()),
  schedule: vi.fn<(update: ProgressUpdate) => void>(),
  close: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/engines/epub/foliate-wrapper', () => ({
  FoliateWrapper: vi.fn(() => new FakeEngine()),
}));
vi.mock('@/services/library-service', async (importOriginal) => ({
  ...(await importOriginal<typeof LibraryService>()),
  getBookById: services.getBookById,
  loadBookBytes: () => Promise.resolve(new Uint8Array()),
  listBooks: () => Promise.resolve([]),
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
  chapterTitle: 'Chapter 3',
  tocItemId: 3,
  chapterFraction: 0.5,
  fraction: percent / 100,
  percent,
});

function open(): () => void {
  const host = document.createElement('div');
  host.getBoundingClientRect = () => ({ left: 100, width: 400 }) as DOMRect;
  return useReaderStore
    .getState()
    .openBook({ bookId: 'b', host, styles: 'css', animatePageTurns: false });
}

const phase = () => useReaderStore.getState().phase;

beforeEach(() => {
  vi.clearAllMocks();
  services.getBookById.mockResolvedValue({ id: 'b', filePath: 'books/b.epub' });
  services.getProgress.mockResolvedValue({ locationCfi: 'cfi-40' });
});

describe('opening a book', () => {
  it('starts at the saved position and never saves the position it opened at', async () => {
    const close = open();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    expect(FakeEngine.latest.open).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      'books/b.epub',
      'cfi-40',
    );
    expect(services.markOpened).toHaveBeenCalledWith('b');

    FakeEngine.latest.relocate(position('open', 0));
    expect(useReaderStore.getState().position?.percent).toBe(0);
    expect(services.schedule).not.toHaveBeenCalled();

    FakeEngine.latest.relocate(position('navigation', 45));
    expect(services.schedule.mock.calls).toEqual([
      [{ locationCfi: 'cfi-45', chapterIndex: 2, scrollFraction: 0.5, percent: 45 }],
    ]);

    close();
    expect(FakeEngine.latest.destroy).toHaveBeenCalled();
    expect(services.close).toHaveBeenCalled();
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
    expect(useReaderStore.getState().problem).toBe('broken');
  });

  it('closing the first of two quick opens does not affect the second', async () => {
    const closeFirst = open();
    open();
    const second = FakeEngine.latest;
    closeFirst();
    await vi.waitFor(() => expect(phase()).toBe('reading'));
    useReaderStore.getState().nextPage();
    expect(second.next).toHaveBeenCalledTimes(1);
    expect(second.destroy).not.toHaveBeenCalled();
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

  it('turns pages with plain arrow keys only', () => {
    open();
    const press = (key: string, init: KeyboardEventInit = {}, target = document.body) => {
      const event = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
      Object.defineProperty(event, 'target', { value: target });
      useReaderStore.getState().handleKey(event);
      return event.defaultPrevented;
    };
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
