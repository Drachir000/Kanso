import type { FoliateBook, FoliateRelocateDetail, FoliateTocItem, View } from 'foliate-js/view.js';
import { clampFraction, clampPercent } from '@/core/reading-progress';
import { extractMetadata, parseBook, type ExtractedBookMetadata } from './book-metadata';
import { detectTaps, type ClientPoint } from './section-gestures';

export interface TocItem {
  id: number;
  label: string;
  /** Null for headings that only group other entries. */
  href: string | null;
  children: TocItem[];
}

export interface RelocateEvent {
  /** `open` is the position the book was opened at. It is not progress, so never save it. */
  reason: 'open' | 'navigation';
  cfi: string;
  /** Position in the reading order of the file, starting at 0. */
  chapterIndex: number;
  chapterTitle: string;
  /** Entry of the table of contents that the page belongs to. */
  tocItemId: number | null;
  /** Position within the chapter, 0..1. */
  chapterFraction: number;
  /** Position within the book, 0..1. Counts the visible page as read, so the last page is 1. */
  fraction: number;
  /** `fraction` as 0..100. */
  percent: number;
}

/** Key repeats and quick taps may queue up this many page turns; more are dropped. */
const MAX_PENDING_TURNS = 2;

class Listeners<T> {
  private readonly callbacks = new Set<(value: T) => void>();

  readonly add = (callback: (value: T) => void): (() => void) => {
    this.callbacks.add(callback);
    return () => void this.callbacks.delete(callback);
  };

  emit(value: T): void {
    for (const callback of this.callbacks) callback(value);
  }
}

/**
 * Renders one ebook into `host`. Padding of `host` becomes page margin and still reacts to taps.
 * Create a new instance for every book. Hides the quirks of foliate-js, which
 * docs/modules/epub-engine.md describes.
 */
export class FoliateWrapper {
  private view: View | null = null;
  private book: FoliateBook | null = null;
  private filename = '';
  private styles = '';
  private opening = true;
  private destroyed = false;
  private latest: FoliateRelocateDetail | null = null;
  private emitted: { event: RelocateEvent; viewport: string } | null = null;
  private pendingTurns = 0;
  /** The chapter that is being unpacked, or the last one that was. */
  private chapterLoad: Promise<unknown> = Promise.resolve();
  /** foliate-js silently ignores jumps during a page turn, so all navigation waits in line. */
  private navigation: Promise<unknown> = Promise.resolve();
  private readonly stopHostTaps: () => void;

  private readonly relocated = new Listeners<RelocateEvent>();
  private readonly tapped = new Listeners<ClientPoint>();
  private readonly keyPressed = new Listeners<KeyboardEvent>();
  private readonly externalLinkOpened = new Listeners<string>();

  /** Each of these returns a function that removes the listener. */
  readonly onRelocate = this.relocated.add;
  readonly onTap = this.tapped.add;
  /** Keys pressed while a page has the focus. They never reach the app's own document. */
  readonly onKeydown = this.keyPressed.add;
  readonly onExternalLink = this.externalLinkOpened.add;

  constructor(
    private readonly host: HTMLElement,
    private readonly options: { animatePageTurns?: boolean } = {},
  ) {
    this.stopHostTaps = detectTaps(host, (point) => this.tapped.emit(point));
  }

  /**
   * Shows the book at `initialCfi`, or at the start, and then reports it with an `open` event.
   * Rejects when the file cannot be read, but not because of `destroy()`. After that call, the
   * promise may stay pending, since the browser stops loading a removed page.
   */
  open(bytes: Uint8Array, filename: string, initialCfi?: string): Promise<void> {
    const opened = this.load(bytes, filename, initialCfi).catch((error: unknown) => {
      if (!this.destroyed) throw error;
    });
    this.navigation = opened.catch(() => undefined);
    return opened;
  }

  next(): Promise<void> {
    return this.turnPage((view) => view.next());
  }

  prev(): Promise<void> {
    return this.turnPage((view) => view.prev());
  }

  /** Accepts a CFI, an `href` from the table of contents, or a chapter index. */
  goTo(target: string | number): Promise<void> {
    return this.navigate(async (view) => {
      // foliate-js would fail on links to files that the book does not contain.
      const resolved = view.resolveNavigation(target);
      if (resolved && resolved.index >= 0) await view.goTo(target);
    });
  }

  goToFraction(fraction: number): Promise<void> {
    return this.navigate((view) => view.goToFraction(clampFraction(fraction)));
  }

  getToc(): TocItem[] {
    return toTocItems(this.book?.toc);
  }

  /** Asynchronous because the cover is only unpacked on demand. */
  getMetadata(): Promise<ExtractedBookMetadata> {
    if (!this.book) return Promise.reject(new Error('No book is open'));
    return extractMetadata(this.book, this.filename);
  }

  /** Style sheet for the pages of the book. Applies at once and to every later chapter. */
  setStyles(css: string): void {
    this.styles = css;
    this.view?.renderer.setStyles?.(css);
  }

  /** Removes the book from the page and frees its object URLs. Safe to call at any time. */
  destroy(): void {
    this.destroyed = true;
    this.stopHostTaps();
    this.view?.close();
    this.view?.remove();
    this.view = null;

    const { book } = this;
    this.book = null;
    // Closing the view does not do this, and would leave the current chapter's images behind.
    const freeUrls = () => book?.destroy?.();
    freeUrls();
    // A chapter that is still being unpacked creates more of them afterwards.
    this.chapterLoad.then(freeUrls, freeUrls);
  }

  private async load(bytes: Uint8Array, filename: string, initialCfi?: string): Promise<void> {
    const book = await parseBook(bytes, filename);
    if (this.isDestroyed()) {
      book.destroy?.();
      return;
    }

    this.filename = filename;
    this.book = book;
    for (const section of book.sections) {
      const load = section.load.bind(section);
      section.load = () => {
        // A page turn that was still moving when the book was closed asks for the next chapter.
        // Nobody would free it again, so the request stays unanswered.
        if (this.destroyed) return new Promise(() => undefined);
        return (this.chapterLoad = Promise.resolve(load()));
      };
    }

    const view = document.createElement('foliate-view');
    Object.assign(view.style, { display: 'block', width: '100%', height: '100%' });
    this.view = view;
    this.host.append(view);

    await view.open(book);
    if (this.isDestroyed()) {
      view.close();
      return;
    }
    this.connect(view);

    await this.showInitialPage(view, initialCfi);
    if (this.isDestroyed()) return;
    this.opening = false;
    this.emitLocation('open');
  }

  /** A method instead of the field, which TypeScript would assume unchanged across an `await`. */
  private isDestroyed(): boolean {
    return this.destroyed;
  }

  private connect(view: View): void {
    const { renderer } = view;
    renderer.setAttribute('margin', '0px');
    if (this.options.animatePageTurns) renderer.setAttribute('animated', '');
    renderer.setStyles?.(this.styles);

    // The view's own `relocate` event does not say why the location changed. It has already
    // updated `lastLocation` when this listener runs.
    renderer.addEventListener('relocate', (event) => {
      this.latest = (event as CustomEvent<FoliateRelocateDetail>).detail;
      // Before the initial position, foliate-js reports the start of the chapter.
      if (this.opening) return;
      if (this.latest.reason !== 'anchor') this.emitLocation('navigation');
      else if (this.emitted && this.isCorrection(this.emitted)) {
        this.emitLocation(this.emitted.event.reason);
      }
    });

    view.addEventListener('load', (event) => {
      const { doc } = (event as CustomEvent<{ doc: Document }>).detail;
      detectTaps(doc, (point) => this.tapped.emit(point));
      doc.addEventListener('keydown', (key) => this.keyPressed.emit(key));
    });

    view.addEventListener('link', (event) => {
      event.preventDefault();
      void this.goTo((event as CustomEvent<{ href: string }>).detail.href);
    });
    view.addEventListener('external-link', (event) => {
      event.preventDefault();
      this.externalLinkOpened.emit((event as CustomEvent<{ href_: string }>).detail.href_);
    });
  }

  private async showInitialPage(view: View, initialCfi?: string): Promise<void> {
    if (initialCfi) {
      try {
        await view.init({ lastLocation: initialCfi });
      } catch {
        // The CFI points to text that does not exist. Its chapter is on screen already.
      }
      if (this.isDestroyed() || view.renderer.getContents().length > 0) return;
    }
    await view.init({});
    if (!this.isDestroyed() && view.renderer.getContents().length === 0) {
      throw new Error('The book has no readable pages');
    }
  }

  /**
   * `anchor` events follow every layout change while the reader stays in place. Right after a
   * chapter appears, they correct a page count that foliate-js first gets wrong. But after
   * rotating the device they describe a different page, which must not replace the position, and
   * while another chapter loads they are meaningless.
   */
  private isCorrection({ event, viewport }: { event: RelocateEvent; viewport: string }): boolean {
    return event.chapterIndex === this.latest?.index && viewport === this.viewport();
  }

  private viewport(): string {
    return `${this.view?.clientWidth ?? 0}x${this.view?.clientHeight ?? 0}`;
  }

  private emitLocation(reason: RelocateEvent['reason']): void {
    const location = this.view?.lastLocation;
    if (this.destroyed || !location || !this.latest) return;

    const fraction = clampFraction(location.fraction ?? 0);
    // Every touch makes foliate-js report the page again, even if it did not change.
    const last = this.emitted?.event;
    if (last?.cfi === location.cfi && last.fraction === fraction) return;

    const event: RelocateEvent = {
      reason,
      cfi: location.cfi,
      chapterIndex: this.latest.index,
      chapterTitle: location.tocItem?.label?.trim() ?? '',
      tocItemId: location.tocItem?.id ?? null,
      chapterFraction: clampFraction(this.latest.fraction),
      fraction,
      percent: clampPercent(fraction * 100),
    };
    this.emitted = { event, viewport: this.viewport() };
    this.relocated.emit(event);
  }

  private async turnPage(turn: (view: View) => Promise<void>): Promise<void> {
    if (this.pendingTurns >= MAX_PENDING_TURNS) return;
    this.pendingTurns += 1;
    try {
      await this.navigate(turn);
    } finally {
      this.pendingTurns -= 1;
    }
  }

  private navigate(step: (view: View) => Promise<unknown>): Promise<void> {
    const done = this.navigation.then(async () => {
      if (!this.view || this.opening) return;
      try {
        await step(this.view);
      } catch (error) {
        if (!this.destroyed) console.error('Could not change the page', error);
      }
    });
    this.navigation = done;
    return done;
  }
}

function toTocItems(items: FoliateTocItem[] | null | undefined): TocItem[] {
  return (items ?? []).map(({ id, label, href, subitems }) => ({
    id,
    label: label?.trim() ?? '',
    href: href ?? null,
    children: toTocItems(subitems),
  }));
}
