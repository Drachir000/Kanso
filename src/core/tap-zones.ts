import type { ComicReadingMode } from './comic-settings';
import type { Point, Size } from './lightbox-transform';
import { stepTowards, type PageDirection } from './reading-mode';
import type { ReadingFlow } from './types';

/**
 * Splits the reading area into three vertical bands. What a band does is data, so mirrored
 * (right-to-left) or user-defined layouts only need another `actions` record.
 */
export type TapZone = 'left' | 'center' | 'right';
export type TapAction =
  | 'previous-page'
  | 'next-page'
  /** Almost a screen up or down. There are no pages to turn while scrolling. */
  | 'scroll-back'
  | 'scroll-forward'
  | 'toggle-hud'
  | 'none';

export interface TapZoneConfig {
  /** Share of the width that each side zone covers, from 0 to 0.5. */
  readonly sideFraction: number;
  readonly actions: Readonly<Record<TapZone, TapAction>>;
}

const SIDE_FRACTION = 0.3;

const STEPS = {
  paginated: { back: 'previous-page', forward: 'next-page' },
  scrolled: { back: 'scroll-back', forward: 'scroll-forward' },
} as const satisfies Record<ReadingFlow, Record<'back' | 'forward', TapAction>>;

/** The side that the next page comes from moves forward, the other one back. */
export function tapZonesFor(flow: ReadingFlow, direction: PageDirection): TapZoneConfig {
  const steps = STEPS[flow];
  return {
    sideFraction: SIDE_FRACTION,
    actions: {
      left: steps[stepTowards('left', direction)],
      center: 'toggle-hud',
      right: steps[stepTowards('right', direction)],
    },
  };
}

export const DEFAULT_TAP_ZONES: TapZoneConfig = tapZonesFor('paginated', 'ltr');

/** `x` is relative to the left edge of the reading area. Boundaries belong to the center. */
export function tapZoneAt(x: number, width: number, sideFraction: number): TapZone {
  const side = width * sideFraction;
  if (x < side) return 'left';
  if (x > width - side) return 'right';
  return 'center';
}

export function resolveTapAction(
  x: number,
  width: number,
  config: TapZoneConfig = DEFAULT_TAP_ZONES,
): TapAction {
  return config.actions[tapZoneAt(x, width, config.sideFraction)];
}

/** Bands from top to bottom, for comics whose pages follow each other downwards. */
const VERTICAL_ACTIONS = {
  top: 'previous-page',
  center: 'toggle-hud',
  bottom: 'next-page',
} as const satisfies Record<string, TapAction>;

/** `point` is relative to the top left corner of the reading area. */
export function resolveComicTap(
  { x, y }: Point,
  { width, height }: Size,
  mode: ComicReadingMode,
): TapAction {
  switch (mode) {
    case 'manga-rtl':
      return resolveTapAction(x, width, tapZonesFor('paginated', 'rtl'));
    case 'comic-ltr':
      return resolveTapAction(x, width, tapZonesFor('paginated', 'ltr'));
    case 'vertical-paginated': {
      const band = tapZoneAt(y, height, SIDE_FRACTION);
      return VERTICAL_ACTIONS[band === 'left' ? 'top' : band === 'right' ? 'bottom' : 'center'];
    }
    case 'webtoon':
      // Nothing to turn. Taps next to the center are often only meant to stop the scrolling.
      return tapZoneAt(x, width, SIDE_FRACTION) === 'center' ? 'toggle-hud' : 'none';
  }
}
