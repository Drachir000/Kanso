import { describe, expect, it } from 'vitest';
import { COMIC_READING_MODES } from '@/core/comic-settings';
import {
  resolveComicTap,
  resolveTapAction,
  tapZoneAt,
  tapZonesFor,
  type TapZoneConfig,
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
