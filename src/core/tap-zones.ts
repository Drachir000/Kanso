import { z } from 'zod';
import type { ComicReadingMode } from './comic-settings';
import type { Point, Size } from './lightbox-transform';
import { stepTowards, type PageDirection } from './reading-mode';
import type { ReadingFlow } from './types';

/** The parts of the reading area that react to taps. */
export const TAP_REGIONS = ['left', 'center', 'right', 'top', 'bottom'] as const;
export type TapRegion = (typeof TAP_REGIONS)[number];

/** What the reader can choose for a region. `hud` shows and hides the controls. */
export const REGION_ACTIONS = ['next', 'prev', 'hud', 'none'] as const;
export type RegionAction = (typeof REGION_ACTIONS)[number];

/** As in a book that runs from left to right. In others, left and right change places. */
export type RegionActions = Readonly<Record<TapRegion, RegionAction>>;

export const TAP_ZONE_PRESETS = [
  'classic',
  'one-handed-right',
  'one-handed-left',
  'top-bottom',
  'custom',
] as const;
export type TapZonePreset = (typeof TAP_ZONE_PRESETS)[number];

export interface TapZoneSettings {
  readonly preset: TapZonePreset;
  /** Kept while another preset is active. */
  readonly custom: RegionActions;
}

const CLASSIC: RegionActions = {
  left: 'prev',
  center: 'hud',
  right: 'next',
  top: 'hud',
  bottom: 'hud',
};

const TOP_BOTTOM: RegionActions = {
  left: 'hud',
  center: 'hud',
  right: 'hud',
  top: 'prev',
  bottom: 'next',
};

/** The bottom is within reach of either thumb, and stays where it is when left and right change. */
export const PRESET_ACTIONS: Readonly<Record<Exclude<TapZonePreset, 'custom'>, RegionActions>> = {
  classic: CLASSIC,
  'one-handed-right': { left: 'prev', center: 'hud', right: 'next', top: 'prev', bottom: 'next' },
  'one-handed-left': { left: 'next', center: 'hud', right: 'prev', top: 'prev', bottom: 'next' },
  'top-bottom': TOP_BOTTOM,
};

/** `classic` for comics that run downwards. */
const CLASSIC_DOWNWARDS: Readonly<Partial<Record<ComicReadingMode, RegionActions>>> = {
  'vertical-paginated': TOP_BOTTOM,
  // Nothing to turn. Taps next to the center are often only meant to stop the scrolling.
  webtoon: { ...CLASSIC, left: 'none', right: 'none' },
};

export const DEFAULT_TAP_ZONE_SETTINGS: TapZoneSettings = { preset: 'classic', custom: CLASSIC };

const actionSchema = (region: TapRegion) => z.enum(REGION_ACTIONS).catch(CLASSIC[region]);

/** Anything unusable gets its default, and the rest is kept. */
export const tapZoneSettingsSchema = z.object({
  preset: z.enum(TAP_ZONE_PRESETS).catch(DEFAULT_TAP_ZONE_SETTINGS.preset),
  custom: z
    .object({
      left: actionSchema('left'),
      center: actionSchema('center'),
      right: actionSchema('right'),
      top: actionSchema('top'),
      bottom: actionSchema('bottom'),
    })
    .catch(CLASSIC),
});

/** Whether there is a region that shows the controls. */
export const opensControls = (actions: RegionActions): boolean =>
  TAP_REGIONS.some((region) => actions[region] === 'hud');

/**
 * What the reader has chosen, before left and right change places. Without any region for the
 * controls, nobody could reach the settings any more to undo that. So the center becomes one.
 */
export function chosenActions({ preset, custom }: TapZoneSettings): RegionActions {
  const actions = preset === 'custom' ? custom : PRESET_ACTIONS[preset];
  return opensControls(actions) ? actions : { ...actions, center: 'hud' };
}

/** The columns, or the bands from top to bottom. */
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
  /** Share of the width that each side zone covers, from 0 to 0.5. The same goes for the height. */
  readonly sideFraction: number;
  /** Without `top` and `bottom`, the center reaches over the full height. */
  readonly actions: Readonly<Record<TapZone, TapAction>> &
    Readonly<Partial<Record<'top' | 'bottom', TapAction>>>;
}

const SIDE_FRACTION = 0.3;

const STEPS = {
  paginated: { prev: 'previous-page', next: 'next-page' },
  scrolled: { prev: 'scroll-back', next: 'scroll-forward' },
} as const satisfies Record<ReadingFlow, Record<'prev' | 'next', TapAction>>;

/**
 * What the reader has chosen belongs to the side that the next page comes from, and not to the
 * right one. So left and right change places where pages run from right to left. The other regions
 * mean the same in every book.
 */
export function tapZonesFor(
  flow: ReadingFlow,
  direction: PageDirection,
  chosen: RegionActions = CLASSIC,
): TapZoneConfig {
  const toTapAction = (action: RegionAction): TapAction =>
    action === 'hud' ? 'toggle-hud' : action === 'none' ? 'none' : STEPS[flow][action];
  const onSide = (side: 'left' | 'right') =>
    toTapAction(stepTowards(side, direction) === 'forward' ? chosen.right : chosen.left);
  return {
    sideFraction: SIDE_FRACTION,
    actions: {
      left: onSide('left'),
      center: toTapAction(chosen.center),
      right: onSide('right'),
      top: toTapAction(chosen.top),
      bottom: toTapAction(chosen.bottom),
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

const turnsPages = (action: TapAction | undefined) =>
  action !== undefined && action !== 'toggle-hud' && action !== 'none';

/**
 * The region of a point. In the corners, two of them meet. The side wins there, unless only the band
 * at the top or bottom turns pages. So whatever turns pages is as large as it can be.
 */
export function tapRegionAt(
  { x, y }: Point,
  { width, height }: Size,
  { sideFraction, actions }: TapZoneConfig,
): TapRegion {
  const column = tapZoneAt(x, width, sideFraction);
  const row = tapZoneAt(y, height, sideFraction);
  if (row === 'center') return column;
  const band = row === 'left' ? 'top' : 'bottom';
  if (column === 'center') return band;
  return turnsPages(actions[band]) && !turnsPages(actions[column]) ? band : column;
}

/** Like `resolveTapAction()`, for a tap whose height matters, too. */
export function resolveTap(
  point: Point,
  size: Size,
  config: TapZoneConfig = DEFAULT_TAP_ZONES,
): TapAction {
  return config.actions[tapRegionAt(point, size, config)] ?? config.actions.center;
}

/** For a tap halfway down the reading area. */
export const resolveTapAction = (x: number, width: number, config?: TapZoneConfig): TapAction =>
  resolveTap({ x, y: 1 }, { width, height: 2 }, config);

/** `point` is relative to the top left corner of the reading area. */
export function resolveComicTap(
  point: Point,
  size: Size,
  mode: ComicReadingMode,
  settings: TapZoneSettings = DEFAULT_TAP_ZONE_SETTINGS,
): TapAction {
  const chosen =
    (settings.preset === 'classic' && CLASSIC_DOWNWARDS[mode]) || chosenActions(settings);
  const direction = mode === 'manga-rtl' ? 'rtl' : 'ltr';
  return resolveTap(point, size, tapZonesFor('paginated', direction, chosen));
}
