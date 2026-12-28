import type { Overlayer } from 'foliate-js/overlayer.js';
import type {
  FoliateAnchor,
  FoliateBook,
  FoliateChapter,
  FoliateRenderer,
  FoliateSection,
  FoliateTarget,
} from 'foliate-js/view.js';
import { describeVisiblePart, planScrollWindow, type StackedChapter } from '@/core/scroll-window';
import { findFirstVisible, TOLERANCE_PX, topOf } from './visible-text';

/** One chapter of the book on the page. */
interface Chapter {
  index: number;
  /** Takes up the space of the chapter. Hidden and without height until the chapter is ready. */
  box: HTMLElement;
  frame: HTMLIFrameElement;
  doc: Document;
  styles: HTMLStyleElement;
  /** Transparent image on top of the text, for highlights. Belongs to the view. */
  overlayer?: Overlayer;
  height: number;
}

interface Place {
  chapter: Chapter;
  /** A number is a share of the chapter's height. */
  target: number | Element | Range;
}

/** The text that stays in place when something around it changes. */
interface Anchor extends Place {
  /** Distance from the top edge of the screen. */
  offset: number;
}

/** Everything that belongs to one uninterrupted stretch of text. A jump elsewhere ends it. */
interface Stretch {
  hasEnded: () => boolean;
  end: () => void;
  /** Resolves when it ends. */
  ended: Promise<void>;
  /** The chapter that is being added. Only one at a time. */
  growing: Promise<unknown> | null;
}

const REPORT_INTERVAL_MS = 200;
/** Fonts can only be measured once they have loaded, but must not hold up the text for long. */
const MAX_FONT_WAIT_MS = 1000;
const GLIDE_MS = 300;
/** What a tap scrolls by, in screens. The rest stays visible to keep the place. */
const STEP = 0.9;
/** Room above a line that was jumped to. Furigana needs some, but it must stay below one line. */
const LINE_MARGIN_PX = 8;
const MAX_IMAGE_HEIGHT = 0.9;

const HIDDEN =
  'position:absolute;top:0;left:0;width:100%;height:0;overflow:hidden;visibility:hidden';

/**
 * Shows a book as one long column. Chapters are added before the reader reaches them and removed
 * when they are far away, so there is no stop between them and long books stay light.
 *
 * It offers the same interface as foliate-js' own paginator and is used in its place. That way
 * `foliate-view` keeps working for links, positions and the table of contents.
 *
 * docs/modules/epub-engine.md explains the rules that keep the text from jumping.
 */
export class SeamlessScrollController extends HTMLElement implements FoliateRenderer {
  private sections: FoliateSection[] = [];
  /** From top to bottom, without gaps. */
  private chapters: Chapter[] = [];
  /** Also contains the chapter that is still hidden. */
  private readonly rendered = new Set<Chapter>();
  private readonly unreadable = new Set<number>();
  private stretch = startStretch();
  private css = '';

  private anchor: Anchor | null = null;
  /** The scroll position at which `anchor` is exactly in place. Any difference is the reader's. */
  private settledTop = 0;

  private moving = false;
  private lastTop = 0;
  private reportTimer: ReturnType<typeof setTimeout> | undefined;
  /** The current glide. Replacing it stops the one before. */
  private glide: symbol | null = null;

  private size = '';
  private readonly sizeObserver = new ResizeObserver(() => this.onResize());
  /** Late fonts or images can change the height of a chapter that is already on the page. */
  private readonly chapterObserver = new ResizeObserver(() => this.onChapterResize());

  constructor(private readonly options: { animated: boolean }) {
    super();
  }

  open(book: FoliateBook): void {
    this.sections = book.sections;
    Object.assign(this.style, {
      display: 'block',
      position: 'relative',
      width: '100%',
      height: '100%',
      overflowX: 'hidden',
      overflowY: 'auto',
      overscrollBehavior: 'contain',
      // Kanso keeps the text in place itself. Both at once would correct twice.
      overflowAnchor: 'none',
      // It would only show the few chapters on the page, and jump when they change.
      scrollbarWidth: 'none',
      outline: 'none',
    });
    this.tabIndex = -1;
    this.addEventListener('scroll', this.onScroll);
    this.addEventListener('scrollend', this.onScrollEnd);
    this.sizeObserver.observe(this);
  }

  getContents(): FoliateChapter[] {
    return this.chapters.map(({ index, doc, overlayer }) => ({ index, doc, overlayer }));
  }

  /** Jumps to a place in the book and resolves once it is on the screen. */
  async goTo(destination: FoliateTarget | Promise<FoliateTarget>): Promise<void> {
    const { index, anchor } = await destination;
    if (!this.sections[index]) return;
    this.glide = null;

    let chapter = this.chapters.find((candidate) => candidate.index === index);
    if (!chapter) {
      this.startOver();
      const { stretch } = this;
      await this.grow(index, 'after');
      if (stretch.hasEnded()) return;
      chapter = this.chapters[0];
      if (!chapter) {
        // The file is missing or broken. Show what follows instead of nothing.
        const next = this.adjacent(index, 1);
        if (next !== undefined) await this.goTo({ index: next });
        return;
      }
    }

    const place = { chapter, target: resolveAnchor(anchor, chapter.doc) };
    this.moveTo(place);
    // Near the end of a chapter, the text can only move to the top if enough of the next follows.
    if (!(await this.makeRoom('after', () => this.roomBelow(startOf(place)) < 0))) return;
    // At the end of the book, earlier chapters have to fill the screen.
    if (!(await this.makeRoom('before', () => this.roomBelow(0) < 0))) return;
    this.moveTo(place);
    // Lets the browser's own keys scroll before the reader has clicked on the text.
    if (document.activeElement === document.body) this.focus({ preventScroll: true });
    this.report('navigation');
    void this.fill();
  }

  next(): Promise<void> {
    if (this.chapters.length > 0) return this.step(1);
    const first = this.adjacent(-1, 1);
    return first === undefined ? Promise.resolve() : this.goTo({ index: first });
  }

  prev(): Promise<void> {
    return this.step(-1);
  }

  setStyles(css: string): void {
    if (css === this.css) return;
    this.css = css;
    const offset = this.anchor?.offset;
    for (const { styles } of this.rendered) styles.textContent = css;
    this.realign(() => this.chapters.forEach((chapter) => this.fit(chapter)));
    void this.settleStyles(offset);
  }

  /**
   * Smaller text can end above the bottom of the screen until the next chapter is there. In that
   * case the browser has moved it down, and this brings it back to where it was.
   */
  private async settleStyles(offset: number | undefined): Promise<void> {
    const { anchor } = this;
    if (anchor && offset !== undefined && Math.abs(anchor.offset - offset) >= 1) {
      const wanted = () => positionOf(anchor) - offset;
      if (!(await this.makeRoom('after', () => this.roomBelow(wanted()) < 0))) return;
      // Unless the reader has scrolled in the meantime.
      if (this.anchor?.target === anchor.target && Math.abs(this.readerOffset()) < 1) {
        this.scrollTop = wanted();
        this.settle(anchor, this.scrollTop);
      }
    }
    if (!this.moving) this.report('anchor');
    void this.fill();
  }

  /** Reports where the reader has scrolled to since the last report, instead of a moment later. */
  reportNow(): void {
    if (Math.abs(this.readerOffset()) >= 1) this.report('scroll');
  }

  destroy(): void {
    this.startOver();
    this.stretch.end();
    this.sections = [];
    this.glide = null;
    clearTimeout(this.reportTimer);
    this.sizeObserver.disconnect();
    this.chapterObserver.disconnect();
    this.removeEventListener('scroll', this.onScroll);
    this.removeEventListener('scrollend', this.onScrollEnd);
  }

  // --- Chapters ---------------------------------------------------------------------------------

  /** Removes all chapters, and gives up the one that is being added. */
  private startOver(): void {
    this.stretch.end();
    this.stretch = startStretch();
    this.anchor = null;
    for (const chapter of [...this.chapters]) this.removeChapter(chapter);
    this.scrollTop = 0;
    this.settledTop = 0;
  }

  /** The next chapter in reading order that can be shown. */
  private adjacent(index: number, step: 1 | -1): number | undefined {
    for (let next = index + step; this.sections[next]; next += step) {
      if (this.sections[next]?.linear !== 'no' && !this.unreadable.has(next)) return next;
    }
    return undefined;
  }

  private neighbour(side: 'before' | 'after'): number | undefined {
    const chapter = side === 'before' ? this.chapters[0] : this.chapters.at(-1);
    return chapter && this.adjacent(chapter.index, side === 'before' ? -1 : 1);
  }

  /** Adds and removes chapters until everything around the reader is ready. */
  private async fill(): Promise<void> {
    const { stretch } = this;
    // Whoever is adding a chapter right now continues here afterwards.
    while (!stretch.hasEnded() && !stretch.growing && this.clientHeight > 0) {
      const { before, after } = {
        before: this.neighbour('before'),
        after: this.neighbour('after'),
      };
      const plan = planScrollWindow(
        this.chapters.map(toStacked),
        { top: this.scrollTop, height: this.clientHeight },
        { before: before !== undefined, after: after !== undefined },
        this.moving,
      );
      this.drop(plan.drop);
      const index = plan.load === 'before' ? before : after;
      if (!plan.load || index === undefined) return;
      await this.grow(index, plan.load);
    }
  }

  /** Adds chapters on one side while `isNeeded`. Resolves to false if a jump came in between. */
  private async makeRoom(side: 'before' | 'after', isNeeded: () => boolean): Promise<boolean> {
    const { stretch } = this;
    while (isNeeded()) {
      const index = this.neighbour(side);
      if (stretch.growing) await stretch.growing;
      else if (index === undefined) break;
      else await this.grow(index, side);
      if (stretch.hasEnded()) return false;
    }
    return true;
  }

  private drop(indexes: readonly number[]): void {
    const chapters = this.chapters.filter(
      (chapter) => indexes.includes(chapter.index) && chapter !== this.anchor?.chapter,
    );
    if (chapters.length === 0) return;
    this.realign(() => chapters.forEach((chapter) => this.removeChapter(chapter)));
  }

  private removeChapter(chapter: Chapter): void {
    this.chapters = this.chapters.filter((other) => other !== chapter);
    this.rendered.delete(chapter);
    this.chapterObserver.unobserve(chapter.doc.body);
    const root = this.getRootNode() as Document | ShadowRoot;
    const hadFocus = root.activeElement === chapter.frame;
    chapter.box.remove();
    // Otherwise the keyboard would stop working once the chapter that was clicked on is gone.
    if (hadFocus) this.focus({ preventScroll: true });
    this.sections[chapter.index]?.unload?.();
  }

  private grow(index: number, side: 'before' | 'after'): Promise<void> {
    const { stretch } = this;
    const growing = this.add(index, side, stretch).finally(() => {
      stretch.growing = null;
    });
    stretch.growing = growing;
    return growing;
  }

  /**
   * Loads a chapter out of sight, at its final place in the page, since moving an iframe would
   * load it again. It takes up space only once it can be measured.
   */
  private async add(index: number, side: 'before' | 'after', stretch: Stretch): Promise<void> {
    const section = this.sections[index];
    if (!section) return;
    const url = await Promise.resolve(section.load()).catch((error: unknown) => {
      console.warn(`Could not unpack chapter ${index}`, error);
      return null;
    });
    if (stretch.hasEnded()) {
      section.unload?.();
      return;
    }

    const box = document.createElement('div');
    const frame = document.createElement('iframe');
    box.style.cssText = HIDDEN;
    frame.style.cssText = `display:block;border:0;width:100%;height:${this.clientHeight}px`;
    // No `allow-scripts`, so scripts inside a book never run.
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.setAttribute('scrolling', 'no');
    box.append(frame);

    const giveUp = () => {
      box.remove();
      section.unload?.();
    };
    let doc: Document | null = null;
    if (typeof url === 'string' && url) {
      const loaded = new Promise((resolve) => {
        frame.addEventListener('load', resolve, { once: true });
      });
      frame.src = url;
      if (side === 'before') this.prepend(box);
      else this.append(box);
      await Promise.race([loaded, stretch.ended]);
      if (stretch.hasEnded()) {
        giveUp();
        return;
      }
      doc = frame.contentDocument;
    }
    if (!doc?.querySelector('body')) {
      this.unreadable.add(index);
      giveUp();
      return;
    }

    const styles = doc.createElement('style');
    styles.textContent = this.css;
    (doc.querySelector('head') ?? doc.documentElement).append(styles);
    const chapter: Chapter = { index, box, frame, doc, styles, height: 0 };
    this.rendered.add(chapter);
    doc.addEventListener('keydown', this.onChapterKey);
    this.dispatchEvent(new CustomEvent('load', { detail: { doc, index } }));
    this.fit(chapter);

    await Promise.race([doc.fonts.ready, wait(MAX_FONT_WAIT_MS), stretch.ended]);
    if (stretch.hasEnded()) {
      this.rendered.delete(chapter);
      giveUp();
      return;
    }

    this.realign(() => {
      this.chapters = side === 'before' ? [chapter, ...this.chapters] : [...this.chapters, chapter];
      box.style.cssText = 'position:relative;width:100%;overflow:hidden';
      this.fit(chapter);
    });
    const attach = (overlayer: Overlayer) => {
      chapter.overlayer = overlayer;
      box.append(overlayer.element);
    };
    this.dispatchEvent(new CustomEvent('create-overlayer', { detail: { doc, index, attach } }));
    this.chapterObserver.observe(doc.body);
  }

  /** Lays a chapter out for the width of the screen and gives it the height that it needs. */
  private fit(chapter: Chapter): void {
    const { doc, frame, box } = chapter;
    setImportant(doc.documentElement, {
      'box-sizing': 'border-box',
      position: 'static',
      width: 'auto',
      height: 'auto',
      'min-height': '0',
      'max-height': 'none',
      margin: '0',
      border: '0',
      padding: '24px 0',
      overflow: 'hidden',
      'overflow-wrap': 'break-word',
    });
    setImportant(doc.body, {
      position: 'static',
      width: 'auto',
      height: 'auto',
      'min-height': '0',
      'max-height': 'none',
      'max-width': '680px',
      margin: '0 auto',
    });
    const maxHeight = `${Math.round(this.clientHeight * MAX_IMAGE_HEIGHT)}px`;
    for (const image of doc.body.querySelectorAll<HTMLElement>('img, svg, video')) {
      setImportant(image, {
        'max-width': '100%',
        'max-height': maxHeight,
        'object-fit': 'contain',
        'box-sizing': 'border-box',
      });
    }

    // Some chapters are at least as high as their window. Without this, they would only ever grow.
    frame.style.height = `${this.clientHeight}px`;
    chapter.height = contentHeight(doc);
    frame.style.height = `${chapter.height}px`;
    if (this.chapters.includes(chapter)) box.style.height = `${chapter.height}px`;
    chapter.overlayer?.redraw();
  }

  // --- Keeping the text in place ----------------------------------------------------------------

  /** How far the reader has scrolled since the anchor was set. */
  private readerOffset(): number {
    return this.scrollTop - this.settledTop;
  }

  /** Applies a change and then moves the text back to where it was, before anything is drawn. */
  private realign(change: () => void): void {
    const readerOffset = this.readerOffset();
    change();
    if (!this.anchor) return;
    this.scrollTop = positionOf(this.anchor) - this.anchor.offset + readerOffset;
    this.settle(this.anchor, this.scrollTop - readerOffset);
  }

  /** Shows a place at the top of the screen, or as close to it as the end of the book allows. */
  private moveTo(place: Place): void {
    this.scrollTop = startOf(place);
    this.settle(place, this.scrollTop);
  }

  /**
   * Remembers where a piece of text really is. `top` has to be read back after scrolling, because
   * browsers round it and stop at both ends.
   */
  private settle(place: Place, top: number): void {
    this.anchor = { ...place, offset: positionOf(place) - top };
    this.settledTop = top;
  }

  /** Text below the screen if the page were scrolled to `top`. Negative if there is not enough. */
  private roomBelow(top: number): number {
    const last = this.chapters.at(-1);
    return (last ? last.box.offsetTop + last.height : 0) - top - this.clientHeight;
  }

  private onResize(): void {
    const size = `${this.clientWidth}x${this.clientHeight}`;
    if (size === this.size || this.clientHeight === 0) return;
    this.size = size;
    this.rendered.forEach((chapter) => this.fit(chapter));
    // Rotating the device moves the scroll position on its own, so it says nothing any more.
    if (this.anchor) this.moveTo(this.anchor);
    this.report('anchor');
    void this.fill();
  }

  private onChapterResize(): void {
    const changed = this.chapters.filter(({ doc, height }) => contentHeight(doc) !== height);
    if (changed.length === 0) return;
    this.realign(() => changed.forEach((chapter) => this.fit(chapter)));
    if (!this.moving) this.report('anchor');
    void this.fill();
  }

  // --- Scrolling --------------------------------------------------------------------------------

  private readonly onScroll = (): void => {
    // Kanso's own corrections cause this event, too.
    if (Math.abs(this.readerOffset()) < 1) return;
    this.moving = true;
    if (!this.glide) this.reportTimer ??= setTimeout(this.onReportTime, REPORT_INTERVAL_MS);
    void this.fill();
  };

  /**
   * Browsers scroll the page around a chapter with all the usual keys, even while the chapter has
   * the focus. The space bar is the exception.
   */
  private readonly onChapterKey = (event: KeyboardEvent): void => {
    if (event.key !== ' ' || event.defaultPrevented) return;
    const target = event.target as Partial<Element> | null;
    if (target?.closest?.('input, textarea, select, button, summary, audio, video')) return;
    event.preventDefault();
    void this.step(event.shiftKey ? -1 : 1);
  };

  private readonly onScrollEnd = (): void => {
    if (this.glide) return;
    this.lastTop = this.scrollTop;
    this.onReportTime();
  };

  private readonly onReportTime = (): void => {
    clearTimeout(this.reportTimer);
    this.reportTimer = undefined;
    this.moving = this.scrollTop !== this.lastTop;
    this.lastTop = this.scrollTop;
    this.reportNow();
    if (this.moving) this.reportTimer = setTimeout(this.onReportTime, REPORT_INTERVAL_MS);
    else void this.fill();
  };

  /** Scrolls by almost one screen. */
  private async step(direction: 1 | -1): Promise<void> {
    if (this.chapters.length === 0) return;
    const distance = direction * STEP * this.clientHeight;
    const hasRoom = await (direction > 0
      ? this.makeRoom('after', () => this.roomBelow(this.scrollTop + distance) < 0)
      : this.makeRoom('before', () => this.scrollTop + distance < 0));
    if (!hasRoom) return;
    await this.glideBy(distance);
    this.onScrollEnd();
  }

  /**
   * Moves in small steps relative to the current position. The browser's own smooth scrolling
   * would stop as soon as a chapter is added above.
   */
  private async glideBy(distance: number): Promise<void> {
    // Without a visible window there are no frames to wait for.
    if (!this.options.animated || document.hidden) {
      this.scrollTop += distance;
      return;
    }
    const glide = Symbol();
    this.glide = glide;
    const start = await nextFrame();
    let moved = 0;
    for (let share = 0; share < 1;) {
      share = Math.min(1, ((await nextFrame()) - start) / GLIDE_MS);
      if (this.glide !== glide) return;
      const before = this.scrollTop;
      this.scrollTop = before + distance * (1 - (1 - share) ** 2) - moved;
      moved += this.scrollTop - before;
    }
    this.glide = null;
  }

  // --- Reporting --------------------------------------------------------------------------------

  /**
   * Tells where the reader is: the first full line on the screen. That line also becomes the
   * anchor, except after a change of layout, when the anchor stays what it was.
   *
   * The numbers describe the screen as a jump to that line would show it, so opening the book at
   * the same line again gives exactly the same ones.
   */
  private report(reason: 'scroll' | 'navigation' | 'anchor'): void {
    const view = { top: this.scrollTop, height: this.clientHeight };
    if (view.height === 0) return;
    for (const chapter of this.chapters) {
      const { offsetTop } = chapter.box;
      if (offsetTop + chapter.height <= view.top) continue;
      const found = findFirstVisible(chapter.doc, view.top - offsetTop);
      if (!found) continue;

      const place = { chapter, target: found };
      if (reason !== 'anchor') this.settle(place, view.top);
      const range = found.cloneRange();
      range.collapse(true);
      const { index } = chapter;
      const lengthOf = (at: number) =>
        this.sections[at]?.linear === 'no' ? 0 : (this.sections[at]?.size ?? 0);
      const top = startOf(place);
      // At the very end of the book, the screen may have stopped a little before that line.
      const end = Math.max(view.top, positionOf(place) + TOLERANCE_PX) + view.height;
      const shown = { top, height: end - top };
      const part = describeVisiblePart(this.chapters.map(toStacked), shown, index, lengthOf);
      this.dispatchEvent(
        new CustomEvent('relocate', { detail: { reason, range, index, ...part } }),
      );
      return;
    }
    // Without any text there is no position. Reporting one would replace the correct one.
  }
}

customElements.define('kanso-seamless-scroll', SeamlessScrollController);

function startStretch(): Stretch {
  let hasEnded = false;
  let resolveEnded = () => {};
  const ended = new Promise<void>((resolve) => (resolveEnded = resolve));
  const end = () => {
    hasEnded = true;
    resolveEnded();
  };
  return { hasEnded: () => hasEnded, end, ended, growing: null };
}

function toStacked({ index, box, height }: Chapter): StackedChapter {
  return { index, top: box.offsetTop, height };
}

function resolveAnchor(anchor: FoliateTarget['anchor'], doc: Document): NonNullable<FoliateAnchor> {
  try {
    return (typeof anchor === 'function' ? anchor(doc) : anchor) ?? 0;
  } catch {
    // The text is not in the book any more. Its chapter still is.
    return 0;
  }
}

/** Distance of a place from the start of the first chapter on the page. */
function positionOf({ chapter, target }: Place): number {
  const inChapter = typeof target === 'number' ? target * chapter.height : topOf(target);
  return chapter.box.offsetTop + inChapter;
}

/**
 * Where the screen has to start to show a place at its top. The first line of a chapter brings
 * the space above it along.
 */
function startOf(place: Place): number {
  const { chapter, target } = place;
  const position = positionOf(place);
  if (typeof target === 'number') return position;
  const start = chapter.box.offsetTop;
  const first = findFirstVisible(chapter.doc, 0);
  if (first && start + topOf(first) >= position - TOLERANCE_PX) return start;
  return Math.max(start, position - LINE_MARGIN_PX);
}

function contentHeight(doc: Document): number {
  return Math.max(1, Math.ceil(doc.documentElement.getBoundingClientRect().height));
}

function setImportant(element: HTMLElement, styles: Record<string, string>): void {
  for (const [name, value] of Object.entries(styles)) {
    element.style.setProperty(name, value, 'important');
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
