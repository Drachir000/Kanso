import type { ComicFitMode, ComicReadingMode, WideSpreadBehavior } from './comic-settings';
import type { ImageSize } from './image-size';
import type { Size } from './lightbox-transform';
import type { VisiblePages } from './preload-window';
import type { PageDirection } from './reading-mode';
import { clampFraction, clampPercent } from './reading-progress';

/*
 * Where every page of a comic is. All pages lie one after another along one axis, and an offset is
 * the distance from the start of the first page to the edge of the screen where reading begins:
 * the top one, the left one, or in a manga the right one.
 */

/** Usual for comics. Used until the real size of a page is known. */
const UNKNOWN_PAGE: ImageSize = { width: 2, height: 3 };

/** Lines of text in a strip would become too long on a monitor. */
export const MAX_STRIP_WIDTH = 800;

/** How far one key press moves a strip. Repeats a little, so that nobody loses their place. */
const STRIP_STEP = 0.9;

/** Browsers round scroll positions. */
const TOLERANCE_PX = 2;

export interface ComicLayoutOptions {
  mode: ComicReadingMode;
  /** Null for pages whose size is not known yet. */
  sizes: readonly (ImageSize | null)[];
  /** The area in which pages are shown. */
  screen: Size;
  fitMode: ComicFitMode;
  wideSpreadBehavior: WideSpreadBehavior;
  /** Whether two pages may stand side by side. See `isTwoUp()`. */
  twoUp: boolean;
  coverSolo: boolean;
}

export interface PageBox extends Size {
  readonly index: number;
}

/** What is on the screen at one time: a page, or two that belong together. */
export interface ComicSlot {
  /** In reading order. */
  readonly pages: readonly PageBox[];
  /** Along the axis. A slot that is longer than the screen is panned before the page turns. */
  readonly offset: number;
  readonly length: number;
  /** Across the axis. */
  readonly breadth: number;
}

export interface ComicLayout {
  readonly axis: 'x' | 'y';
  /** False for one continuous strip. */
  readonly isPaged: boolean;
  readonly isTwoUp: boolean;
  readonly screen: Size;
  readonly slots: readonly ComicSlot[];
  /** The number of the slot of every page. */
  readonly slotOfPage: readonly number[];
  /** The length of the screen along the axis. */
  readonly screenLength: number;
  readonly totalLength: number;
}

export interface ComicPosition {
  pageIndex: number;
  /** How much of the page has already left the screen, or of what there is to pan. From 0 to 1. */
  fraction: number;
}

export const isWide = (size: ImageSize | null | undefined): boolean =>
  !!size && size.width > size.height;

/** Two pages only fit next to each other where they do not have to become smaller for it. */
export function isTwoUp(mode: ComicReadingMode, isEnabled: boolean, screen: Size): boolean {
  return (
    isEnabled && screen.width > screen.height && (mode === 'manga-rtl' || mode === 'comic-ltr')
  );
}

/**
 * Groups pages into spreads. A wide page already is a spread, so it always stays alone. Both pages
 * around it do too, if they have nobody else.
 */
export function pairPages(
  sizes: readonly (ImageSize | null)[],
  { twoUp, coverSolo }: Pick<ComicLayoutOptions, 'twoUp' | 'coverSolo'>,
): number[][] {
  const groups: number[][] = [];
  for (let page = 0; page < sizes.length;) {
    const next = page + 1;
    const isAlone =
      !twoUp ||
      (coverSolo && page === 0) ||
      isWide(sizes[page]) ||
      next >= sizes.length ||
      isWide(sizes[next]);
    groups.push(isAlone ? [page] : [page, next]);
    page += isAlone ? 1 : 2;
  }
  return groups;
}

/** The pages of a spread as they appear from left to right. */
export const leftToRight = <T>(pages: readonly T[], direction: PageDirection): T[] =>
  direction === 'rtl' ? pages.toReversed() : [...pages];

export function layOutComic(options: ComicLayoutOptions): ComicLayout {
  const { mode, sizes, screen } = options;
  const isPaged = mode !== 'webtoon';
  const axis = mode === 'manga-rtl' || mode === 'comic-ltr' ? 'x' : 'y';
  const screenLength = axis === 'x' ? screen.width : screen.height;
  const groups = isPaged ? pairPages(sizes, options) : sizes.map((_, index) => [index]);

  const slotOfPage: number[] = [];
  let offset = 0;
  const slots = groups.map((group, slotIndex): ComicSlot => {
    const pages = isPaged ? fitPages(group, options) : [stripPage(group[0] ?? 0, options)];
    for (const page of group) slotOfPage[page] = slotIndex;
    const width = pages.reduce((sum, page) => sum + page.width, 0);
    const height = Math.max(...pages.map((page) => page.height));
    const [along, breadth] = axis === 'x' ? [width, height] : [height, width];
    // Less than one pixel too much is only a rounding error, and no reason to pan.
    const length = isPaged && along < screenLength + 1 ? screenLength : along;
    const slot = { pages, offset, length, breadth };
    offset += length;
    return slot;
  });
  return {
    axis,
    isPaged,
    isTwoUp: options.twoUp,
    screen,
    slots,
    slotOfPage,
    screenLength,
    totalLength: offset,
  };
}

/** Whole pixels, so that there is never a gap between two pages. */
function stripPage(index: number, { sizes, screen }: ComicLayoutOptions): PageBox {
  const { width, height } = sizes[index] ?? UNKNOWN_PAGE;
  const stripWidth = Math.min(MAX_STRIP_WIDTH, screen.width);
  return {
    index,
    width: stripWidth,
    height: Math.max(1, Math.round((stripWidth * height) / width)),
  };
}

/** All pages of a spread get the same height. */
function fitPages(group: readonly number[], options: ComicLayoutOptions): PageBox[] {
  const { sizes, screen, fitMode, wideSpreadBehavior, twoUp } = options;
  const pages = group.map((index) => {
    const { width, height } = sizes[index] ?? UNKNOWN_PAGE;
    return { index, ratio: width / height };
  });
  const ratio = pages.reduce((sum, page) => sum + page.ratio, 0);
  const isWidePage = group.length === 1 && isWide(sizes[group[0] ?? 0]);
  // A single page is as large as the ones in the pairs around it.
  const availableWidth =
    twoUp && group.length === 1 && !isWidePage ? screen.width / 2 : screen.width;

  const heightForWidth = availableWidth / ratio;
  const fit =
    isWidePage && screen.width <= screen.height
      ? wideSpreadBehavior === 'fit-height-pan'
        ? 'fit-height'
        : 'fit-screen'
      : fitMode;
  const height =
    fit === 'fit-height'
      ? screen.height
      : fit === 'fit-width'
        ? heightForWidth
        : Math.min(screen.height, heightForWidth);
  return pages.map((page) => ({ index: page.index, width: height * page.ratio, height }));
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The last offset that can be scrolled to. */
const maxOffset = ({ totalLength, screenLength }: ComicLayout) =>
  Math.max(0, totalLength - screenLength);

/** How far a slot can be panned. */
const panLength = (slot: ComicSlot, { screenLength }: ComicLayout) =>
  Math.max(0, slot.length - screenLength);

/** The number of the slot that contains `offset`. */
function slotIndexAt({ slots }: ComicLayout, offset: number): number {
  let low = 0;
  let high = slots.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((slots[middle]?.offset ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The slot that is being read. While a page is being turned, that is the one in the middle. */
export function currentSlotIndex(layout: ComicLayout, offset: number): number {
  return slotIndexAt(
    layout,
    layout.isPaged ? offset + layout.screenLength / 2 : clamp(offset, 0, maxOffset(layout)),
  );
}

export function visiblePages(layout: ComicLayout, offset: number): VisiblePages {
  const start = currentSlotIndex(layout, offset);
  const end = layout.isPaged
    ? start
    : slotIndexAt(layout, clamp(offset, 0, maxOffset(layout)) + layout.screenLength - 1);
  return {
    first: layout.slots[start]?.pages[0]?.index ?? 0,
    last: layout.slots[end]?.pages.at(-1)?.index ?? 0,
  };
}

/** What to remember about an offset. `offsetOf` leads back to it, also on another screen. */
export function positionAt(layout: ComicLayout, offset: number): ComicPosition {
  const { isPaged, slots } = layout;
  if (!isPaged && offset > 0 && offset >= maxOffset(layout) - TOLERANCE_PX) {
    // The last page of a strip may be too short to ever reach the top of the screen.
    return { pageIndex: slots.length - 1, fraction: 1 };
  }
  const slot = slots[currentSlotIndex(layout, offset)];
  if (!slot) return { pageIndex: 0, fraction: 0 };
  const range = isPaged ? panLength(slot, layout) : slot.length;
  return {
    pageIndex: slot.pages[0]?.index ?? 0,
    fraction: range > 0 ? clampFraction((offset - slot.offset) / range) : 0,
  };
}

export function offsetOf(layout: ComicLayout, { pageIndex, fraction }: ComicPosition): number {
  const page = clamp(pageIndex, 0, layout.slotOfPage.length - 1);
  const slot = layout.slots[layout.slotOfPage[page] ?? 0];
  if (!slot) return 0;
  const range = layout.isPaged ? panLength(slot, layout) : slot.length;
  return clamp(slot.offset + clampFraction(fraction) * range, 0, maxOffset(layout));
}

/** Counts what has been on the screen, so that the end is always 100 %. */
export function percentAt(layout: ComicLayout, offset: number): number {
  const pageCount = layout.slotOfPage.length;
  if (pageCount === 0) return 0;
  const { last } = visiblePages(layout, offset);
  if (layout.isPaged) return ((last + 1) / pageCount) * 100;
  if (offset >= maxOffset(layout) - TOLERANCE_PX) return 100;
  const slot = layout.slots[layout.slotOfPage[last] ?? 0];
  if (!slot) return 0;
  const seen = clampFraction((offset + layout.screenLength - slot.offset) / slot.length);
  return clampPercent(((last + seen) / pageCount) * 100);
}

/**
 * Where a tap or a key leads. A page that is longer than the screen is shown bit by bit before it
 * turns, and going back leads to its end. Null at both ends of the comic.
 */
export function stepFrom(
  layout: ComicLayout,
  offset: number,
  step: 'forward' | 'back',
): number | null {
  const sign = step === 'forward' ? 1 : -1;
  if (!layout.isPaged) {
    const target = clamp(offset + sign * STRIP_STEP * layout.screenLength, 0, maxOffset(layout));
    return Math.abs(target - offset) < 1 ? null : target;
  }

  const index = currentSlotIndex(layout, offset);
  const slot = layout.slots[index];
  if (!slot) return null;
  const range = panLength(slot, layout);
  if (range > 0) {
    const stops = Math.ceil(range / (STRIP_STEP * layout.screenLength));
    const stride = range / stops;
    const panned = clamp(offset - slot.offset, 0, range);
    const slack = TOLERANCE_PX / stride;
    const next =
      step === 'forward'
        ? Math.floor(panned / stride + slack) + 1
        : Math.ceil(panned / stride - slack) - 1;
    if (next >= 0 && next <= stops) return slot.offset + next * stride;
  }
  const neighbour = layout.slots[index + sign];
  if (!neighbour) return null;
  return neighbour.offset + (step === 'back' ? panLength(neighbour, layout) : 0);
}
