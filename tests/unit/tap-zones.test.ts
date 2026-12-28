import { describe, expect, it } from 'vitest';
import { COMIC_READING_MODES } from '@/core/comic-settings';
import {
  chosenActions,
  DEFAULT_TAP_ZONE_SETTINGS,
  opensControls,
  PRESET_ACTIONS,
  resolveComicTap,
  resolveTap,
  resolveTapAction,
  TAP_ZONE_PRESETS,
  tapZoneAt,
  tapZoneSettingsSchema,
  tapZonesFor,
  type RegionActions,
  type TapZoneConfig,
  type TapZoneSettings,
} from '@/core/tap-zones';

describe('tap zones', () => {
  describe.each([
    ['portrait phone', 412],
    ['landscape phone', 915],
    ['desktop window', 1920],
  ])('%s (%i px wide)', (_, width) => {
    const side = width * 0.3;

    it.each([
      ['the left edge', 0, 'previous-page'],
      ['just inside the left zone', side - 0.5, 'previous-page'],
      ['the left boundary', side, 'toggle-hud'],
      ['the middle', width / 2, 'toggle-hud'],
      ['the right boundary', width - side, 'toggle-hud'],
      ['just inside the right zone', width - side + 0.5, 'next-page'],
      ['the right edge', width, 'next-page'],
    ])('%s', (_name, x, action) => {
      expect(resolveTapAction(x, width)).toBe(action);
    });
  });

  it('counts taps in the margins outside of the page to the nearest side', () => {
    expect(tapZoneAt(-20, 400, 0.3)).toBe('left');
    expect(tapZoneAt(420, 400, 0.3)).toBe('right');
  });

  it('supports mirrored actions and other zone widths', () => {
    const mirrored: TapZoneConfig = {
      sideFraction: 0.5,
      actions: { left: 'next-page', center: 'toggle-hud', right: 'previous-page' },
    };
    expect(resolveTapAction(199, 400, mirrored)).toBe('next-page');
    expect(resolveTapAction(201, 400, mirrored)).toBe('previous-page');
  });

  it.each([
    ['paginated', 'ltr', ['previous-page', 'toggle-hud', 'next-page']],
    ['paginated', 'rtl', ['next-page', 'toggle-hud', 'previous-page']],
    ['scrolled', 'ltr', ['scroll-back', 'toggle-hud', 'scroll-forward']],
    ['scrolled', 'rtl', ['scroll-forward', 'toggle-hud', 'scroll-back']],
  ] as const)('%s book, pages running %s', (flow, direction, expected) => {
    const zones = tapZonesFor(flow, direction);
    expect([10, 200, 390].map((x) => resolveTapAction(x, 400, zones))).toEqual(expected);
  });
});

describe('tap zones of comics', () => {
  const PHONE = { width: 400, height: 800 };
  const left = { x: 10, y: 400 };
  const right = { x: 390, y: 400 };
  const top = { x: 200, y: 10 };
  const bottom = { x: 200, y: 790 };

  it.each([
    ['manga-rtl', left, 'next-page'],
    ['manga-rtl', right, 'previous-page'],
    ['manga-rtl', top, 'toggle-hud'],
    ['manga-rtl', bottom, 'toggle-hud'],
    ['comic-ltr', left, 'previous-page'],
    ['comic-ltr', right, 'next-page'],
    ['comic-ltr', top, 'toggle-hud'],
    ['vertical-paginated', top, 'previous-page'],
    ['vertical-paginated', bottom, 'next-page'],
    ['vertical-paginated', left, 'toggle-hud'],
    ['vertical-paginated', right, 'toggle-hud'],
    ['webtoon', left, 'none'],
    ['webtoon', right, 'none'],
    ['webtoon', top, 'toggle-hud'],
    ['webtoon', bottom, 'toggle-hud'],
  ] as const)('%s at %o: %s', (mode, point, action) => {
    expect(resolveComicTap(point, PHONE, mode)).toBe(action);
  });

  it.each(COMIC_READING_MODES)('%s shows the controls after a tap in the middle', (mode) => {
    expect(resolveComicTap({ x: 200, y: 400 }, PHONE, mode)).toBe('toggle-hud');
  });
});

describe('tap zones that the reader has chosen', () => {
  const PHONE = { width: 400, height: 800 };
  const POINTS = {
    left: { x: 10, y: 400 },
    center: { x: 200, y: 400 },
    right: { x: 390, y: 400 },
    top: { x: 200, y: 10 },
    bottom: { x: 200, y: 790 },
  };
  const CORNERS = {
    topLeft: { x: 10, y: 10 },
    topRight: { x: 390, y: 10 },
    bottomLeft: { x: 10, y: 790 },
    bottomRight: { x: 390, y: 790 },
  };
  const custom = (actions: Partial<RegionActions>): TapZoneSettings => ({
    preset: 'custom',
    custom: { ...DEFAULT_TAP_ZONE_SETTINGS.custom, ...actions },
  });
  const tapAll = <K extends string>(
    points: Record<K, { x: number; y: number }>,
    settings: TapZoneSettings,
    direction: 'ltr' | 'rtl' = 'ltr',
    flow: 'paginated' | 'scrolled' = 'paginated',
  ) => {
    const config = tapZonesFor(flow, direction, chosenActions(settings));
    return Object.fromEntries(
      Object.entries<{ x: number; y: number }>(points).map(([name, point]) => [
        name,
        resolveTap(point, PHONE, config),
      ]),
    );
  };

  it.each([
    ['classic', 'previous-page', 'next-page', 'toggle-hud', 'toggle-hud'],
    ['one-handed-right', 'previous-page', 'next-page', 'previous-page', 'next-page'],
    ['one-handed-left', 'next-page', 'previous-page', 'previous-page', 'next-page'],
    ['top-bottom', 'toggle-hud', 'toggle-hud', 'previous-page', 'next-page'],
  ] as const)('%s', (preset, left, right, top, bottom) => {
    const settings = { ...DEFAULT_TAP_ZONE_SETTINGS, preset };
    expect(tapAll(POINTS, settings)).toEqual({ left, center: 'toggle-hud', right, top, bottom });
    // Left and right change places, and nothing else does.
    expect(tapAll(POINTS, settings, 'rtl')).toEqual({
      left: right,
      center: 'toggle-hud',
      right: left,
      top,
      bottom,
    });
  });

  it('can be set for every region', () => {
    const settings = custom({
      left: 'none',
      center: 'next',
      right: 'prev',
      top: 'hud',
      bottom: 'none',
    });
    const expected = { center: 'next-page', top: 'toggle-hud', bottom: 'none' };
    expect(tapAll(POINTS, settings)).toEqual({ ...expected, left: 'none', right: 'previous-page' });
    expect(tapAll(POINTS, settings, 'rtl')).toEqual({
      ...expected,
      left: 'previous-page',
      right: 'none',
    });
  });

  it('move by a screen while scrolling', () => {
    const settings = { ...DEFAULT_TAP_ZONE_SETTINGS, preset: 'one-handed-right' } as const;
    expect(tapAll(POINTS, settings, 'ltr', 'scrolled')).toEqual({
      left: 'scroll-back',
      center: 'toggle-hud',
      right: 'scroll-forward',
      top: 'scroll-back',
      bottom: 'scroll-forward',
    });
  });

  it('give the corners to whatever turns pages, and to the side if both do', () => {
    const corners = (settings: TapZoneSettings) => tapAll(CORNERS, settings);
    expect(corners(DEFAULT_TAP_ZONE_SETTINGS)).toEqual({
      topLeft: 'previous-page',
      topRight: 'next-page',
      bottomLeft: 'previous-page',
      bottomRight: 'next-page',
    });
    expect(corners({ ...DEFAULT_TAP_ZONE_SETTINGS, preset: 'top-bottom' })).toEqual({
      topLeft: 'previous-page',
      topRight: 'previous-page',
      bottomLeft: 'next-page',
      bottomRight: 'next-page',
    });
    expect(corners(custom({ left: 'none', top: 'prev', bottom: 'next' }))).toEqual({
      topLeft: 'previous-page',
      topRight: 'next-page',
      bottomLeft: 'next-page',
      bottomRight: 'next-page',
    });
    expect(corners(custom({ left: 'none', right: 'none' }))).toEqual({
      topLeft: 'none',
      topRight: 'none',
      bottomLeft: 'none',
      bottomRight: 'none',
    });
  });

  it('always leave a way to the controls', () => {
    const everywhere = custom({
      left: 'prev',
      center: 'none',
      right: 'next',
      top: 'next',
      bottom: 'next',
    });
    expect(opensControls(everywhere.custom)).toBe(false);
    expect(chosenActions(everywhere)).toEqual({ ...everywhere.custom, center: 'hud' });
    // Any other region is as good as the center.
    const below = custom({ center: 'next', top: 'none', bottom: 'hud' });
    expect(chosenActions(below)).toBe(below.custom);
    for (const preset of TAP_ZONE_PRESETS) {
      expect(opensControls(chosenActions({ ...everywhere, preset }))).toBe(true);
    }
  });

  it.each([
    ['manga-rtl', 'previous-page', 'next-page'],
    ['comic-ltr', 'next-page', 'previous-page'],
    ['vertical-paginated', 'next-page', 'previous-page'],
    ['webtoon', 'next-page', 'previous-page'],
  ] as const)('apply to comics: %s', (mode, left, right) => {
    const settings = { ...DEFAULT_TAP_ZONE_SETTINGS, preset: 'one-handed-left' } as const;
    const at = (point: { x: number; y: number }) => resolveComicTap(point, PHONE, mode, settings);
    expect([at(POINTS.left), at(POINTS.right)]).toEqual([left, right]);
    expect([at(POINTS.top), at(POINTS.bottom)]).toEqual(['previous-page', 'next-page']);
    expect(at(POINTS.center)).toBe('toggle-hud');
  });

  it('reads what is stored, and repairs only what is broken', () => {
    const settings = custom({ top: 'next' });
    expect(tapZoneSettingsSchema.parse(settings)).toEqual(settings);
    expect(tapZoneSettingsSchema.parse({ preset: 'swipe', custom: { left: 'jump' } })).toEqual(
      DEFAULT_TAP_ZONE_SETTINGS,
    );
    expect(tapZoneSettingsSchema.parse({ preset: 'custom', custom: { left: 'next' } })).toEqual(
      custom({ left: 'next' }),
    );
    expect(tapZoneSettingsSchema.parse({ preset: 'top-bottom', custom: 7 })).toEqual({
      ...DEFAULT_TAP_ZONE_SETTINGS,
      preset: 'top-bottom',
    });
    expect(tapZoneSettingsSchema.safeParse('classic').success).toBe(false);
    expect(Object.keys(PRESET_ACTIONS)).toEqual(TAP_ZONE_PRESETS.filter((id) => id !== 'custom'));
  });
});
