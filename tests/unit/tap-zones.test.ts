import { describe, expect, it } from 'vitest';
import { resolveTapAction, tapZoneAt, tapZonesFor, type TapZoneConfig } from '@/core/tap-zones';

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
