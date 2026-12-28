import {
  currentSlotIndex,
  offsetOf,
  positionAt,
  stepFrom,
  type ComicLayout,
  type ComicPosition,
} from '@/core/comic-layout';

interface ScrollerEvents {
  /** Other pages may be on the screen now, for whatever reason. */
  onShow: (layout: ComicLayout, offset: number) => void;
  /** The reader went somewhere. */
  onMove: (layout: ComicLayout, offset: number, position: ComicPosition) => void;
  /** The pages started to move, but not because of `goTo`. */
  onScroll: () => void;
}

/** While pages move, the browser reports it with every frame. */
const STILL_AFTER_MS = 80;

/**
 * Moves through the pages of a comic. The browser does the scrolling itself, including the snapping
 * to pages, because nothing else follows a finger as smoothly.
 *
 * Browsers stop anywhere on a page that is longer than the screen, also when it has only just
 * arrived, and the reader would miss its beginning. So such a page only offers its two ends to
 * snap to, until it is marked with `data-settled`. After that it can be panned freely.
 */
export class ComicScroller {
  private layout: ComicLayout | null = null;
  /** Where the pages were when this last looked. */
  private lastOffset = 0;
  /** Where a running animation leads. The next key press goes on from there. */
  private target: number | null = null;
  private lastMovedAt = -Infinity;
  private readonly listeners = new AbortController();

  constructor(
    private readonly area: HTMLElement,
    /** Has one child per slot of the layout. */
    private readonly track: HTMLElement,
    private position: ComicPosition,
    private readonly events: ScrollerEvents,
  ) {
    const { signal } = this.listeners;
    const forgetTarget = () => {
      this.target = null;
    };
    area.addEventListener('scroll', () => this.onScroll(), { signal, passive: true });
    area.addEventListener('scrollend', () => this.onScrollEnd(), { signal });
    area.addEventListener('pointerdown', forgetTarget, { signal });
    area.addEventListener('wheel', forgetTarget, { signal, passive: true });
  }

  destroy(): void {
    this.listeners.abort();
  }

  get isMoving(): boolean {
    return performance.now() - this.lastMovedAt < STILL_AFTER_MS;
  }

  /** Has to be called right after the pages were laid out. Stays at the same place. */
  setLayout(layout: ComicLayout): void {
    const before = this.layout;
    this.layout = layout;
    if (before && before.isPaged !== layout.isPaged) {
      // How far a strip was scrolled says nothing about how far a page should be panned.
      this.position = { ...this.position, fraction: 0 };
    }
    const target = offsetOf(layout, this.position);
    const isSamePlace =
      before?.axis === layout.axis &&
      before.screenLength === layout.screenLength &&
      Math.abs(offsetOf(before, this.position) - target) < 1;
    // A page ahead turned out to have another size, which must not disturb a running swipe.
    if (isSamePlace) this.settle(this.offset);
    else this.jump(target);
    this.events.onShow(layout, this.offset);
  }

  step(direction: 'forward' | 'back'): void {
    const { layout } = this;
    if (!layout) return;
    const target = stepFrom(layout, this.target ?? this.offset, direction);
    if (target === null) return;
    this.target = target;
    this.settle(target);
    const isCalm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.scrollTo(target, isCalm ? 'instant' : 'smooth');
  }

  goTo(position: ComicPosition): void {
    const { layout } = this;
    if (!layout) {
      // The first layout starts there.
      this.position = position;
      return;
    }
    this.jump(offsetOf(layout, position));
    this.position = position;
    this.events.onShow(layout, this.offset);
    this.events.onMove(layout, this.offset, position);
  }

  /** The distance from the start of the comic. Browsers count backwards from right to left. */
  private get offset(): number {
    return this.layout?.axis === 'x' ? Math.abs(this.area.scrollLeft) : this.area.scrollTop;
  }

  private jump(offset: number): void {
    this.target = null;
    this.settle(offset);
    this.scrollTo(offset, 'instant');
    this.lastOffset = this.offset;
  }

  private scrollTo(offset: number, behavior: ScrollBehavior): void {
    if (this.layout?.axis === 'x') {
      const left = this.area.dir === 'rtl' ? -offset : offset;
      this.area.scrollTo({ left, top: 0, behavior });
    } else {
      this.area.scrollTo({ left: 0, top: offset, behavior });
    }
  }

  private onScroll(): void {
    const { layout, area } = this;
    if (!layout) return;
    // The window has another size already, but the pages are still laid out for the old one.
    const length = layout.axis === 'x' ? area.clientWidth : area.clientHeight;
    if (Math.abs(length - layout.screenLength) > 1) return;

    const { offset } = this;
    // Only an echo of `jump()`.
    if (Math.abs(offset - this.lastOffset) < 1) return;
    this.lastOffset = offset;
    this.lastMovedAt = performance.now();
    this.position = positionAt(layout, offset);
    this.events.onScroll();
    this.events.onShow(layout, offset);
    this.events.onMove(layout, offset, this.position);
  }

  private onScrollEnd(): void {
    this.target = null;
    this.settle(this.offset);
  }

  private settle(offset: number): void {
    if (!this.layout) return;
    const current = this.track.children[currentSlotIndex(this.layout, offset)];
    for (const slot of this.track.querySelectorAll(':scope > [data-settled]')) {
      if (slot !== current) slot.removeAttribute('data-settled');
    }
    current?.setAttribute('data-settled', '');
  }
}
