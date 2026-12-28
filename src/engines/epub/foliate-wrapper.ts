import type { FoliateBook, FoliateRelocateDetail, FoliateTocItem, View } from 'foliate-js/view.js';
import { shorten } from '@/core/book-text';
import type { ImageFile } from '@/core/image-file';
import type { Box } from '@/core/menu-placement';
import type { JumpTarget, Passage } from '@/core/navigation-history';
import {
  needsNewPages,
  resolveReadingLayout,
  stepTowards,
  type ReadingLayout,
  type ReadingPreferences,
  type TextLayout,
} from '@/core/reading-mode';
import { clampFraction, clampPercent } from '@/core/reading-progress';
import { AnnotationLayer, type HighlightMark } from './annotations';
import { extractMetadata, parseBook, type ExtractedBookMetadata } from './book-metadata';
import { adaptStyles, manageChapterLoading } from './chapter-loading';
import { charOffsetOf, findPassage } from './chapter-offsets';
import { extractImage, illustrationAt } from './image-extractor';
import { SeamlessScrollController } from './seamless-scroll';
import { detectSwipes, detectTaps, toAppCoordinates, type ClientPoint } from './section-gestures';
import { detectEdgeDrag, type EdgeDragHandler } from '@/engines/edge-drag';
import { detectPinch } from '@/engines/pinch';
import {
  DEFAULT_BOOK_STYLES,
  FontFaceInjector,
  placeStyles,
  type BookStyles,
  type PageMargins,
} from './style-injector';
import { findTappedWords, readContext, type TappedWord, type TextContext } from './text-context';
import {
  firstVisibleLine,
  readText,
  textRects,
  trimToText,
  visibleBox,
  wordOfReading,
} from './text-range';
import { watchSelection } from './text-selection';
import { toAppBox, visibleAreaOf } from './visible-area';
import { expand } from './visible-text';
import { detectBookLayout, detectShownLayout, readChapterLayout } from './writing-mode';

export interface TocItem {
  id: number;
  label: string;
  /** Null for headings that only group other entries. */
  href: string | null;
  children: TocItem[];
}

export interface RelocateEvent {
  /**
   * Only `navigation` is progress. `open` is the position the book was opened at, and `layout`
   * the same position after a change of the reading mode or the typography. Never save those two.
   */
  reason: 'open' | 'layout' | 'navigation';
  cfi: string;
  /** Position in the reading order of the file, starting at 0. */
  chapterIndex: number;
  /**
   * Where the page starts, in characters from the start of the chapter. 0 in books with a fixed
   * design, whose pages are chapters of their own.
   */
  charOffset: number;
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

/** Text that the reader has selected. */
export interface TextSelection {
  /** Without readings above kanji. Paragraphs are separated by line breaks. */
  text: string;
  cfiRange: string;
  chapterIndex: number;
  /** Where it starts, in characters from the start of the chapter. */
  charOffset: number;
  chapterTitle: string;
  /** The box around its visible part, in viewport coordinates of the app. */
  rect: Box;
  /** False in books with a fixed design, on whose pages nothing can be drawn. */
  canHighlight: boolean;
  /** What is needed to read it correctly. Null if it spans several paragraphs. */
  context: TextContext | null;
}

export interface HighlightActivation {
  id: string;
  /** Like in `TextSelection`. */
  rect: Box;
}

/** A tap that may be about a word with kanji. */
export interface KanjiTap {
  /** Never empty. The most likely one comes first. */
  words: readonly TappedWord[];
  /** Does what the tap would have done otherwise. For when none of the words has any kanji. */
  passOn: () => void;
}

/** Where a piece of text is on the screen. */
export interface TextPlace {
  /** The box around its first line, in viewport coordinates of the app. */
  box: Box;
  isVertical: boolean;
}

/** Text that has moved less than this is still where it was. */
const MAX_SHIFT_PX = 2;

/** Key repeats and quick taps may queue up this many page turns; more are dropped. */
const MAX_PENDING_TURNS = 2;

/**
 * foliate-js puts this share of the width between pages. Kanso's own margins replace it, but a little
 * has to stay: the number of pages is rounded up, so without any slack a rounding error could add
 * an empty one.
 */
const PAGE_GAP = '0.5%';

/** A font moves the text once it has loaded, but must not hold up page turns for long. */
const MAX_FONT_WAIT_MS = 1000;

/** Far less than a page, as a share of the whole book. */
const WITHIN_PAGE = 0.0005;

/** Enough to recognise a page. */
const EXCERPT_LENGTH = 140;

const DEFAULT_PREFERENCES: ReadingPreferences = {
  flow: 'paginated',
  verticalFlow: 'paginated',
  writingMode: 'auto',
};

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
 * Renders one ebook into `host`. Padding of `host` adds to the page margins and still reacts to taps.
 * Create a new instance for every book. Hides the quirks of foliate-js, which
 * docs/modules/epub-engine.md describes.
 */
export class FoliateWrapper {
  private view: View | null = null;
  private book: FoliateBook | null = null;
  private filename = '';
  private styles = DEFAULT_BOOK_STYLES;
  /** What the pages on the screen were last given. Null while there are none yet. */
  private appliedStyles: BookStyles | null = null;
  private isRestyling = false;
  private readonly fontFaces = new FontFaceInjector();
  private preferences = DEFAULT_PREFERENCES;
  private layout: ReadingLayout = resolveReadingLayout(DEFAULT_PREFERENCES, 'ltr');
  /** The book is not on the screen yet, or not any more, because its pages are being built. */
  private opening = true;
  private destroyed = false;
  private latest: FoliateRelocateDetail | null = null;
  private emitted: { event: RelocateEvent; viewport: string } | null = null;
  /**
   * Where the reader is. Changes only when they navigate, not when the layout does. So however
   * often the layout changes, it always comes back to the same page.
   */
  private place: string | null = null;
  private pendingTurns = 0;
  private endChapterLoading: () => Promise<unknown> = () => Promise.resolve();
  /** foliate-js silently ignores jumps during a page turn, so all navigation waits in line. */
  private navigation: Promise<unknown> = Promise.resolve();
  private readonly stopHostGestures: (() => void)[];
  /** Outlives the pages, which are built again for every reading mode. */
  private readonly annotations = new AnnotationLayer();
  private selection: {
    doc: Document;
    range: Range;
    details: Omit<TextSelection, 'rect'>;
  } | null = null;
  /** Text that somebody wants to stay next to. */
  private followed: { doc: Document; range: Range; box: Box; onMove: () => void } | null = null;
  private isFollowingText = false;
  private isKanjiTapMode = false;
  private edgeDrag: EdgeDragHandler | null = null;
  /** Books with a fixed design do not tell which chapters are on the screen. */
  private readonly chapterIndexes = new WeakMap<Document, number>();

  private readonly relocated = new Listeners<RelocateEvent>();
  private readonly tapped = new Listeners<ClientPoint>();
  private readonly imageActivated = new Listeners<Promise<ImageFile>>();
  private isExtracting = false;
  private readonly keyPressed = new Listeners<KeyboardEvent>();
  private readonly externalLinkOpened = new Listeners<string>();
  private readonly layoutChanged = new Listeners<ReadingLayout>();
  private readonly selectionChanged = new Listeners<TextSelection | null>();
  private readonly highlightActivated = new Listeners<HighlightActivation>();
  private readonly kanjiTapped = new Listeners<KanjiTap>();

  /** Each of these returns a function that removes the listener. */
  readonly onRelocate = this.relocated.add;
  readonly onTap = this.tapped.add;
  /**
   * Called when the reader taps or pinches an illustration, instead of `onTap`. The file is still
   * being unpacked then. The promise rejects if that fails.
   */
  readonly onImageActivate = this.imageActivated.add;
  /** Keys pressed while a page has the focus. They never reach the app's own document. */
  readonly onKeydown = this.keyPressed.add;
  readonly onExternalLink = this.externalLinkOpened.add;
  /** Called once the layout of a book is known, and whenever it changes. */
  readonly onLayout = this.layoutChanged.add;
  /**
   * Called when the reader has selected text, and again whenever that text moves on the screen.
   * Null means that nothing is selected any more, or that it is not visible any more.
   */
  readonly onSelectionChange = this.selectionChanged.add;
  /** Called when the reader taps a highlight, instead of `onTap`. */
  readonly onHighlightActivate = this.highlightActivated.add;
  /** Called for taps on or next to kanji, instead of `onTap`. See `setKanjiTapMode()`. */
  readonly onKanjiTap = this.kanjiTapped.add;

  constructor(
    private readonly host: HTMLElement,
    private readonly options: { animatePageTurns?: boolean } = {},
  ) {
    this.stopHostGestures = this.listenForGestures(host, null);
  }

  /**
   * Shows the book at a place, or at the start, and then reports it with an `open` event. If the
   * place is not in the book, `fraction` says about where it should be, 0..1.
   * Rejects when the file cannot be read, but not because of `destroy()`. After that call, the
   * promise may stay pending, since the browser stops loading a removed page.
   */
  open(bytes: Uint8Array, filename: string, place?: JumpTarget, fraction = 0): Promise<void> {
    const opened = this.load(bytes, filename, place, fraction).catch((error: unknown) => {
      if (!this.destroyed) throw error;
    });
    this.navigation = opened.catch(() => undefined);
    return opened;
  }

  /** The next page, or almost a screen further down while scrolling. */
  next(): Promise<void> {
    return this.turnPage((view) => view.next());
  }

  prev(): Promise<void> {
    return this.turnPage((view) => view.prev());
  }

  /**
   * Accepts a CFI, an `href` from the table of contents, a chapter index, or a passage. The passage
   * stays marked as long as it is on the screen.
   */
  goTo(target: JumpTarget | number): Promise<void> {
    return this.navigate(async (view) => {
      if (typeof target === 'object') {
        await this.showPassage(view, target);
        return;
      }
      // foliate-js would fail on links to files that the book does not contain.
      const resolved = view.resolveNavigation(target);
      if (resolved && resolved.index >= 0) await view.goTo(target);
    });
  }

  goToFraction(fraction: number): Promise<void> {
    return this.navigate((view) => view.goToFraction(clampFraction(fraction)));
  }

  /** Goes to a CFI that may come from another file of the same book, or else to `fraction`. */
  resume(cfi: string | null, fraction: number): Promise<void> {
    return this.navigate((view) => this.showPlace(view, cfi ?? undefined, fraction));
  }

  getToc(): TocItem[] {
    return toTocItems(this.book?.toc);
  }

  /** Asynchronous because the cover is only unpacked on demand. */
  getMetadata(): Promise<ExtractedBookMetadata> {
    if (!this.book) return Promise.reject(new Error('No book is open'));
    return extractMetadata(this.book, this.filename);
  }

  /**
   * How the pages look. Applies to the open book at the same position, and to every later chapter.
   * Changes that move text wait in line with page turns. If they come faster than the pages can be
   * laid out, such as from a slider, only the latest is applied.
   */
  setStyles(changes: Partial<BookStyles>): void {
    const before = this.styles;
    this.styles = { ...before, ...changes };
    this.fontFaces.update(this.styles.fontFaces);
    if (!this.view) return;
    const { layout, margins, paint } = this.styles;
    if (layout !== before.layout || !hasSameMargins(margins, before.margins)) {
      if (this.isRestyling) return;
      this.isRestyling = true;
      void this.inLine(() => {
        this.isRestyling = false;
        return this.restyle();
      });
    } else if (paint !== before.paint && !this.isRestyling && this.appliedStyles) {
      this.applyStyles(this.view);
    }
  }

  /** How the reader wants to read. Changes the open book in place, at the same position. */
  setPreferences(preferences: ReadingPreferences): Promise<void> {
    this.preferences = preferences;
    // Until then, opening the book takes care of it.
    return this.book ? this.inLine(() => this.updateLayout()) : Promise.resolve();
  }

  /** Replaces all highlights. They stay when the reading mode changes. */
  setHighlights(highlights: readonly HighlightMark[]): void {
    this.annotations.set(highlights);
  }

  addHighlight(highlight: HighlightMark): void {
    this.annotations.add(highlight);
  }

  updateHighlight(highlight: HighlightMark): void {
    this.annotations.add(highlight);
  }

  removeHighlight(id: string): void {
    this.annotations.remove(id);
  }

  clearHighlights(): void {
    this.annotations.clear();
  }

  clearSelection(): void {
    this.selection?.doc.getSelection()?.removeAllRanges();
    this.dropSelection();
  }

  /** Whether taps on kanji are something special. They are not, unless this is called. */
  setKanjiTapMode(enabled: boolean): void {
    this.isKanjiTapMode = enabled;
  }

  /** Who gets drags that go up or down along the side of the page. Null leaves them to the page. */
  setEdgeDrag(handler: EdgeDragHandler | null): void {
    this.edgeDrag = handler;
  }

  /**
   * Where a passage is on the screen. As soon as it is somewhere else, `onMove` is called once.
   * Null if it cannot be seen. Only one passage is followed at a time.
   */
  followPassage(passage: Passage, onMove: () => void): TextPlace | null {
    this.followed = null;
    const doc = this.view?.renderer
      .getContents()
      .find((chapter) => this.chapterIndexes.get(chapter.doc) === passage.chapterIndex)?.doc;
    const range = doc && findPassage(doc, passage);
    const box = range && this.findFirstLine(doc, range);
    if (!box) return null;
    this.followed = { doc, range, box, onMove };
    return { box, isVertical: readChapterLayout(doc).isVertical };
  }

  unfollowPassage(): void {
    this.followed = null;
  }

  /** Whether the place that a CFI points to, or the start of its range, is on the screen. */
  isLocationVisible(cfi: string): boolean {
    const { view } = this;
    const { index, anchor } = view?.resolveNavigation(cfi) ?? {};
    // Pages with a fixed design are shown as a whole, and foliate-js knows no places on them.
    if (view?.isFixedLayout) return index === this.latest?.index;
    const doc = view?.renderer.getContents().find((chapter) => chapter.index === index)?.doc;
    if (!doc || typeof anchor !== 'function') return false;
    try {
      const target = anchor(doc);
      if (!target || typeof target === 'number') return false;
      if ('collapse' in target) target.collapse(true);
      const [rect] = [...expand(target).getClientRects()].filter(({ height }) => height > 0);
      return rect !== undefined && visibleBox([toAppBox(doc, rect)], visibleAreaOf(doc)) !== null;
    } catch {
      // The text is not in the book any more.
      return false;
    }
  }

  /** How the text on the screen begins. Empty if there is none. */
  getExcerpt(): string {
    const start = this.view?.lastLocation?.range;
    const doc = start?.startContainer.ownerDocument;
    if (!start || !doc) return '';
    const rest = doc.createRange();
    rest.selectNodeContents(doc.body);
    rest.setStart(start.startContainer, start.startOffset);
    return shorten(readText(rest, EXCERPT_LENGTH + 1).replaceAll('\n', ' '), EXCERPT_LENGTH);
  }

  /** Removes the book from the page and frees its object URLs. Safe to call at any time. */
  destroy(): void {
    this.reportScrolling();
    this.destroyed = true;
    for (const stop of this.stopHostGestures) stop();
    this.closeView();

    const { book } = this;
    this.book = null;
    // Closing the view does not do this, and would leave the current chapter's images behind.
    const freeUrls = () => book?.destroy?.();
    freeUrls();
    // A chapter that is still being unpacked creates more of them afterwards.
    void this.endChapterLoading().then(freeUrls);
  }

  private async load(
    bytes: Uint8Array,
    filename: string,
    place: JumpTarget | undefined,
    fraction: number,
  ): Promise<void> {
    const book = await parseBook(bytes, filename);
    if (this.isDestroyed()) {
      book.destroy?.();
      return;
    }

    this.filename = filename;
    this.book = book;
    this.endChapterLoading = manageChapterLoading(book);
    adaptStyles(book);

    const detected = await detectBookLayout(book);
    if (this.isDestroyed()) return;
    this.setLayout(this.resolveLayout(detected));
    await this.showBook(book, place, fraction);
    if (this.isDestroyed()) return;
    this.opening = false;
    this.emitLocation('open');
  }

  /** Builds the pages for the current layout and shows the one at `place`. */
  private async showBook(book: FoliateBook, place?: JumpTarget, fraction = 0): Promise<void> {
    const { flow } = this.layout;
    const view = document.createElement('foliate-view');
    Object.assign(view.style, {
      display: 'block',
      boxSizing: 'border-box',
      width: '100%',
      height: '100%',
    });
    this.view = view;
    this.host.append(view);

    const animated = this.options.animatePageTurns ?? false;
    await (flow === 'scrolled'
      ? view.open(book, new SeamlessScrollController({ animated }))
      : view.open(book));
    if (this.isDestroyed()) {
      view.close();
      return;
    }
    this.connect(view);
    const isFound = await this.showInitialPage(view, place, fraction);
    this.place = isFound && typeof place === 'string' ? place : null;
  }

  private closeView(): void {
    this.dropSelection();
    this.leaveFollowed();
    this.annotations.disconnect();
    this.view?.close();
    this.view?.remove();
    this.view = null;
    this.appliedStyles = null;
  }

  private resolveLayout(detected: TextLayout): ReadingLayout {
    const fixedPages = this.book?.rendition?.layout === 'pre-paginated';
    return resolveReadingLayout(this.preferences, detected, fixedPages);
  }

  private setLayout(layout: ReadingLayout): void {
    this.layout = layout;
    this.layoutChanged.emit(layout);
  }

  /**
   * Changes to what the reader prefers now. The pages are built again if they have to look
   * different, because foliate-js decides about their direction only once per chapter.
   */
  private async updateLayout(detected = this.layout.detected): Promise<void> {
    const { book, view } = this;
    if (!book || !view) return;
    const layout = this.resolveLayout(detected);
    if (!needsNewPages(this.layout, layout)) {
      const isTurned = layout.shown !== this.layout.shown;
      this.setLayout(layout);
      this.adaptPages(view);
      if (isTurned) {
        // The margins belong to other sides now.
        this.appliedStyles = null;
        await this.restyle();
      }
      return;
    }

    this.reportScrolling();
    this.expectNewLayout();
    this.opening = true;
    try {
      this.setLayout(layout);
      this.closeView();
      await this.showBook(book, this.place ?? undefined);
    } finally {
      this.opening = false;
    }
    this.emitLocation('layout');
  }

  /** The position of a scrolled book is reported with a short delay. This makes up for it. */
  private reportScrolling(): void {
    const renderer = this.view?.renderer;
    if (renderer instanceof SeamlessScrollController) renderer.reportNow();
  }

  /** The text moves to other pages or lines. Reports about that are not progress. */
  private expectNewLayout(): void {
    if (this.emitted) this.emitted.event = { ...this.emitted.event, reason: 'layout' };
  }

  private applyStyles(view: View): void {
    this.appliedStyles = this.styles;
    const { css, padding } = placeStyles(this.styles, this.layout);
    if (view.style.padding !== padding) view.style.padding = padding;
    // Such a page usually is one large picture.
    view.style.filter = (this.layout.fixedPages && this.styles.imageFilter) || '';
    view.renderer.setStyles?.(css);
  }

  /** Applies styles that move text, and shows the page with the reader's place again. */
  private async restyle(): Promise<void> {
    const { view, place } = this;
    // Pages that were built in the meantime already have the new styles.
    if (!view || this.appliedStyles === this.styles) return;
    this.reportScrolling();
    this.expectNewLayout();
    this.applyStyles(view);
    const { renderer } = view;
    // While scrolling, the text stays where it is without a jump.
    if (view.isFixedLayout || renderer instanceof SeamlessScrollController) return;

    this.opening = true;
    try {
      // Counts the pages now instead of a moment later. The place may be on one that is new.
      renderer.render?.();
      if (await this.loadNewFonts(view)) renderer.render?.();
      if (this.view !== view) return;
      // foliate-js itself may only know that the reader was "on the last page", which can be
      // anywhere now.
      const target = place === null ? null : view.resolveNavigation(place);
      if (target) await renderer.goTo(target);
    } finally {
      this.opening = false;
    }
    this.emitLocation('layout');
  }

  /** Waits for fonts that the text on the screen has just started to use. False if there are none. */
  private async loadNewFonts({ renderer }: View): Promise<boolean> {
    const loading = renderer.getContents().filter(({ doc }) => doc.fonts.status === 'loading');
    if (loading.length === 0) return false;
    const timeout = new Promise((resolve) => setTimeout(resolve, MAX_FONT_WAIT_MS));
    await Promise.race([Promise.all(loading.map(({ doc }) => doc.fonts.ready)), timeout]);
    return true;
  }

  /** A method instead of the field, which TypeScript would assume unchanged across an `await`. */
  private isDestroyed(): boolean {
    return this.destroyed;
  }

  private connect(view: View): void {
    const { renderer } = view;
    renderer.setAttribute('margin', '0px');
    renderer.setAttribute('gap', PAGE_GAP);
    this.applyStyles(view);
    this.adaptPages(view);
    this.annotations.connect(view);

    // The view's own `relocate` event does not say why the location changed. It has already
    // updated `lastLocation` when this listener runs.
    renderer.addEventListener('relocate', (event) => {
      this.latest = (event as CustomEvent<FoliateRelocateDetail>).detail;
      this.adaptPages(view);
      this.followText();
      this.forgetFound();
      // Before the initial position, foliate-js reports the start of the chapter.
      if (this.opening) return;
      if (this.latest.reason !== 'anchor') this.emitLocation('navigation');
      else if (this.emitted && this.isCorrection(this.emitted)) {
        this.emitLocation(this.emitted.event.reason);
      }
    });

    renderer.addEventListener('scroll', () => this.followText());

    view.addEventListener('load', (event) => {
      const { doc, index } = (event as CustomEvent<{ doc: Document; index: number }>).detail;
      const { direction } = this.layout.forced;
      if (direction) {
        // foliate-js looks at these attributes, and not only at the style.
        doc.documentElement.dir = direction;
        doc.body.removeAttribute('dir');
      }
      this.chapterIndexes.set(doc, index);
      this.fontFaces.addTo(doc);
      this.listenForGestures(doc, index);
      this.listenForPinches(doc, index);
      watchSelection(doc, (range) => this.onSelected(doc, index, range));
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

  /**
   * Adjusts foliate-js to the direction of the pages. A chapter may differ from the rest of its
   * book, so this runs again after every change of place.
   */
  private adaptPages(view: View): void {
    const { renderer } = view;
    if (view.isFixedLayout || this.layout.flow === 'scrolled') return;
    // By default, foliate-js splits vertical pages into two short tiers.
    const isVertical = this.layout.shown === 'vertical-rl';
    setAttribute(renderer, 'max-column-count', isVertical ? '1' : '2');
    setAttribute(renderer, 'max-inline-size', isVertical ? '800px' : '720px');
    const animated = Boolean(this.options.animatePageTurns) && this.pagesFollowFinger();
    renderer.toggleAttribute('animated', animated);

    // Only pages that nobody has restyled can tell what the publisher intended.
    const { forced, detected } = this.layout;
    const [chapter] = renderer.getContents();
    if (!this.book || !chapter || forced.lines || forced.direction) return;
    const shown = detectShownLayout(this.book, chapter);
    if (shown && shown !== detected) void this.inLine(() => this.updateLayout(shown));
  }

  /**
   * foliate-js lets the page follow the finger. That fits if the pages of the chapter lie side by
   * side in reading order. Vertical pages lie below each other, and a horizontal chapter in a
   * vertical book runs the other way.
   */
  private pagesFollowFinger(): boolean {
    const { view } = this;
    if (view?.isFixedLayout) return false;
    const doc = view?.renderer.getContents()[0]?.doc;
    if (!doc) return true;
    const { isVertical, isRtl } = readChapterLayout(doc);
    return !isVertical && isRtl === (this.layout.direction === 'rtl');
  }

  /** Gestures in a chapter never reach the page around it, so both have to be watched. */
  private listenForGestures(
    target: Document | HTMLElement,
    chapterIndex: number | null,
  ): (() => void)[] {
    const isOwnSwipe = () =>
      this.layout.flow === 'paginated' &&
      (window.visualViewport?.scale ?? 1) <= 1 &&
      !this.pagesFollowFinger();
    return [
      // Before the others, since a touch can only belong to one of them.
      detectEdgeDrag(target, {
        handler: () => this.edgeDrag,
        toAppX: (x) => ('defaultView' in target ? toAppCoordinates(target, x, 0).clientX : x),
        // Between the lines and the edge of the page. Anywhere else, the mouse selects text.
        allowsMouse: (element) =>
          chapterIndex === null || ((element as Element | null)?.matches('html, body') ?? false),
      }),
      detectTaps(target, (point, { element, x, y }) => {
        // The selection may be in another chapter, or the tap next to the text. Asks the browser,
        // because the event for a selection that has just been removed comes later than the tap.
        if (this.selection?.doc.getSelection()?.type === 'Range') {
          this.clearSelection();
          return;
        }
        // In books with a fixed design, a page usually is one large image. If tapping it did not
        // turn the page, nothing would.
        const image = this.view?.isFixedLayout ? null : illustrationAt(element);
        if (image && chapterIndex !== null) {
          this.activateImage(image, chapterIndex);
          return;
        }
        const passOn = () => {
          if (chapterIndex === null || !this.activateHighlight(chapterIndex, x, y)) {
            this.tapped.emit(point);
          }
        };
        const words =
          this.isKanjiTapMode && chapterIndex !== null && 'defaultView' in target
            ? findTappedWords(target, chapterIndex, x, y)
            : [];
        if (words.length > 0) this.kanjiTapped.emit({ words, passOn });
        else passOn();
      }),
      detectSwipes(target, isOwnSwipe, (fingerMovedTo) => {
        // The finger pulls the next page over from the opposite side.
        const side = fingerMovedTo === 'right' ? 'left' : 'right';
        const step = stepTowards(side, this.layout.direction);
        void (step === 'forward' ? this.next() : this.prev());
      }),
    ];
  }

  private listenForPinches(doc: Document, chapterIndex: number): void {
    detectPinch(doc, illustrationAt, (image) => this.activateImage(image, chapterIndex));
  }

  private activateImage(image: Element, chapterIndex: number): void {
    // Tapping again while a large file is being unpacked must not open a second one afterwards.
    if (!this.book || this.isExtracting) return;
    this.isExtracting = true;
    const loading = extractImage(this.book, chapterIndex, image).finally(() => {
      this.isExtracting = false;
    });
    this.imageActivated.emit(loading);
  }

  /** Returns whether there is a highlight at this point of a chapter. */
  private activateHighlight(chapterIndex: number, x: number, y: number): boolean {
    const id = this.annotations.hitTest(chapterIndex, x, y);
    const place = id === null ? null : this.annotations.locate(id);
    const rect = place && this.findVisibleBox(place.doc, place.range);
    if (id === null || !rect) return false;
    this.highlightActivated.emit({ id, rect });
    return true;
  }

  private findVisibleBox(doc: Document, range: Range): Box | null {
    return visibleBox(
      textRects(range).map((rect) => toAppBox(doc, rect)),
      visibleAreaOf(doc),
    );
  }

  private findFirstLine(doc: Document, range: Range): Box | null {
    return firstVisibleLine(
      textRects(range).map((rect) => toAppBox(doc, rect)),
      visibleAreaOf(doc),
      readChapterLayout(doc).isVertical,
    );
  }

  private onSelected(doc: Document, chapterIndex: number, selected: Range | null): void {
    const { view } = this;
    const word = selected && wordOfReading(selected);
    if (word) {
      // The browser reports this as a new selection.
      doc
        .getSelection()
        ?.setBaseAndExtent(
          word.startContainer,
          word.startOffset,
          word.endContainer,
          word.endOffset,
        );
      return;
    }
    const range = selected && trimToText(selected);
    if (!view || !range) {
      if (this.selection?.doc === doc) this.dropSelection();
      return;
    }
    // Every chapter has a selection of its own, but there is only one menu.
    for (const chapter of view.renderer.getContents()) {
      if (chapter.doc !== doc) chapter.doc.getSelection()?.removeAllRanges();
    }
    const { tocItem } = view.getProgressOf(chapterIndex, range);
    this.selection = {
      doc,
      range,
      details: {
        text: readText(range),
        cfiRange: view.getCFI(chapterIndex, range),
        chapterIndex,
        charOffset: charOffsetOf(range),
        chapterTitle: tocItem?.label?.trim() ?? '',
        canHighlight: !view.isFixedLayout,
        context: readContext(range, chapterIndex),
      },
    };
    this.reportSelection();
  }

  /** Text that was scrolled out of sight or left by turning the page is given up. */
  private reportSelection(): void {
    if (!this.selection) return;
    const { doc, range, details } = this.selection;
    const rect = this.findVisibleBox(doc, range);
    if (rect) this.selectionChanged.emit({ ...details, rect });
    else this.clearSelection();
  }

  /** Checks where the selected and the followed text are now, at most once per frame. */
  private followText(): void {
    if ((!this.selection && !this.followed) || this.isFollowingText) return;
    this.isFollowingText = true;
    requestAnimationFrame(() => {
      this.isFollowingText = false;
      this.reportSelection();
      this.checkFollowed();
    });
  }

  private checkFollowed(): void {
    if (!this.followed) return;
    const { doc, range, box } = this.followed;
    const now = this.findFirstLine(doc, range);
    const isSame =
      now !== null &&
      Math.abs(now.left - box.left) <= MAX_SHIFT_PX &&
      Math.abs(now.top - box.top) <= MAX_SHIFT_PX;
    if (!isSame) this.leaveFollowed();
  }

  private leaveFollowed(): void {
    const { followed } = this;
    this.followed = null;
    followed?.onMove();
  }

  private dropSelection(): void {
    if (!this.selection) return;
    this.selection = null;
    this.selectionChanged.emit(null);
  }

  /** Jumps to a piece of text and marks it. */
  private async showPassage(view: View, passage: Passage): Promise<void> {
    if (!this.book?.sections[passage.chapterIndex]) return;
    this.annotations.setFound(null);
    await view.renderer.goTo({
      index: passage.chapterIndex,
      anchor: (doc) => findPassage(doc, passage) ?? 0,
    });
    if (this.view === view) this.annotations.setFound(passage);
  }

  /** The mark is only there to find the passage, so it goes when the reader moves on. */
  private forgetFound(): void {
    if (!this.annotations.hasFound || this.opening) return;
    const found = this.annotations.locateFound();
    if (!found || !this.findVisibleBox(found.doc, found.range)) this.annotations.setFound(null);
  }

  /** Shows a place, or what is at `fraction` if it is not there. Resolves to whether it was. */
  private async showPlace(
    view: View,
    place: JumpTarget | undefined,
    fraction: number,
  ): Promise<boolean> {
    let isFound = false;
    try {
      if (typeof place === 'object') {
        await this.showPassage(view, place);
        isFound = true;
      } else if (place) {
        const target = view.resolveNavigation(place);
        isFound = target ? this.book?.sections[target.index] !== undefined : false;
        if (target && isFound) await view.renderer.goTo(target);
      }
    } catch {
      // The place is in text that does not exist. Its chapter is on screen already.
      isFound = false;
    }
    if (!isFound && fraction > 0 && !this.isDestroyed()) {
      // `fraction` is where the page ends, and the next one would start there.
      await view.goToFraction(clampFraction(fraction - WITHIN_PAGE));
    }
    return isFound;
  }

  /** Resolves to whether `place` was found. */
  private async showInitialPage(
    view: View,
    place: JumpTarget | undefined,
    fraction: number,
  ): Promise<boolean> {
    const isFound = await this.showPlace(view, place, fraction);
    if (this.isDestroyed()) return false;
    if (view.renderer.getContents().length > 0) return isFound;
    await view.init({});
    if (!this.isDestroyed() && view.renderer.getContents().length === 0) {
      throw new Error('The book has no readable pages');
    }
    return false;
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

    if (reason === 'navigation') this.place = location.cfi;
    this.place ??= location.cfi;

    const fraction = clampFraction(location.fraction ?? 0);
    // Every touch makes foliate-js report the page again, even if it did not change.
    const last = this.emitted?.event;
    if (last?.cfi === location.cfi && last.fraction === fraction) return;

    const event: RelocateEvent = {
      reason,
      cfi: location.cfi,
      chapterIndex: this.latest.index,
      charOffset: location.range ? charOffsetOf(location.range) : 0,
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
    return this.inLine(async () => {
      if (this.view && !this.opening) await step(this.view);
    });
  }

  /** Runs one step after the other. Never rejects. */
  private inLine(step: () => Promise<void>): Promise<void> {
    const done = this.navigation.then(async () => {
      if (this.destroyed) return;
      try {
        await step();
      } catch (error) {
        if (!this.isDestroyed()) console.error('Could not change the page', error);
      }
    });
    this.navigation = done;
    return done;
  }
}

const hasSameMargins = (a: PageMargins, b: PageMargins) =>
  a.top === b.top && a.bottom === b.bottom && a.side === b.side;

/** Some attributes make foliate-js lay out the page again, even if the value stays the same. */
function setAttribute(element: Element, name: string, value: string): void {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function toTocItems(items: FoliateTocItem[] | null | undefined): TocItem[] {
  return (items ?? []).map(({ id, label, href, subitems }) => ({
    id,
    label: label?.trim() ?? '',
    href: href ?? null,
    children: toTocItems(subitems),
  }));
}
