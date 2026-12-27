import { describe, expect, it } from 'vitest';
import {
  clampPan,
  clampPinchScale,
  clampScale,
  DOUBLE_TAP_SCALE,
  FIT,
  fitInto,
  isPinchedAway,
  isSwipedAway,
  scaleByWheel,
  toggleZoom,
  zoomAround,
  type Point,
  type Transform,
} from '@/core/lightbox-transform';

const PHONE = { width: 400, height: 900 };
/** As wide as the phone and 600 px high. */
const PORTRAIT = fitInto({ width: 800, height: 1200 }, PHONE);

/** Which part of the image is at a point of the screen. */
const partAt = ({ scale, x, y }: Transform, point: Point) => ({
  x: (point.x - x) / scale,
  y: (point.y - y) / scale,
});

describe('scale', () => {
  it.each([
    [0.2, 1],
    [1, 1],
    [3.3, 3.3],
    [8, 8],
    [40, 8],
  ])('limits %f to %f', (scale, expected) => {
    expect(clampScale(scale)).toBe(expected);
  });

  it('may fall below the size of the screen only while pinching', () => {
    expect(clampPinchScale(0.7)).toBe(0.7);
    expect(clampPinchScale(0.01)).toBeGreaterThan(0);
    expect(clampPinchScale(40)).toBe(8);
  });
});

describe('fitInto', () => {
  it('shows the whole image as large as possible', () => {
    expect(PORTRAIT).toEqual({ width: 400, height: 600 });
    expect(fitInto({ width: 100, height: 1000 }, PHONE)).toEqual({ width: 90, height: 900 });
    expect(fitInto({ width: 40, height: 40 }, PHONE)).toEqual({ width: 400, height: 400 });
  });

  it('takes the whole screen for an image without a known size', () => {
    expect(fitInto({ width: 0, height: 0 }, PHONE)).toEqual(PHONE);
  });
});

describe('zoomAround', () => {
  it.each<[string, Transform, number, Point]>([
    ['the whole image', FIT, 4, { x: 120, y: -80 }],
    ['an image that is enlarged and moved', { scale: 2, x: 30, y: -50 }, 5, { x: -150, y: 200 }],
    ['an image that gets smaller', { scale: 6, x: 300, y: 10 }, 1.5, { x: 10, y: 10 }],
  ])('keeps the part of the image under the finger for %s', (_, before, scale, point) => {
    const after = zoomAround(before, scale, point);
    expect(after.scale).toBe(scale);
    expect(partAt(after, point).x).toBeCloseTo(partAt(before, point).x);
    expect(partAt(after, point).y).toBeCloseTo(partAt(before, point).y);
  });

  it('follows two fingers that move while they zoom', () => {
    const before = { scale: 2, x: 30, y: -50 };
    const from = { x: 50, y: 60 };
    const to = { x: -20, y: 90 };
    const after = zoomAround(before, 3, from, to);
    expect(partAt(after, to).x).toBeCloseTo(partAt(before, from).x);
    expect(partAt(after, to).y).toBeCloseTo(partAt(before, from).y);
  });
});

describe('clampPan', () => {
  it('stops at the edges of the image', () => {
    // 1200 x 1800 on a screen of 400 x 900.
    const far = { scale: 3, x: 5000, y: -5000 };
    expect(clampPan(far, PORTRAIT, PHONE)).toEqual({ scale: 3, x: 400, y: -450 });
    const near = { scale: 3, x: -120, y: 80 };
    expect(clampPan(near, PORTRAIT, PHONE)).toEqual(near);
  });

  it('centres a side that fits on the screen', () => {
    // 480 x 720: only wider than the screen.
    const moved = { scale: 1.2, x: 100, y: 100 };
    expect(clampPan(moved, PORTRAIT, PHONE)).toEqual({ scale: 1.2, x: 40, y: 0 });
    expect(clampPan({ ...FIT, x: -9, y: 9 }, PORTRAIT, PHONE)).toEqual(FIT);
  });
});

describe('toggleZoom', () => {
  it('enlarges the image where it was tapped, and then shows all of it again', () => {
    const point = { x: 100, y: -200 };
    const enlarged = toggleZoom(FIT, point);
    expect(enlarged.scale).toBe(DOUBLE_TAP_SCALE);
    expect(partAt(enlarged, point)).toEqual(point);
    expect(toggleZoom(enlarged, { x: 0, y: 0 })).toEqual(FIT);
  });

  it('shows all of an image that was enlarged in another way', () => {
    expect(toggleZoom({ scale: 1.1, x: 5, y: 5 }, { x: 0, y: 0 })).toEqual(FIT);
  });
});

describe('scaleByWheel', () => {
  it('enlarges when the wheel turns up, and comes back when it turns down as far', () => {
    const larger = scaleByWheel(1, -100, false);
    expect(larger).toBeGreaterThan(1.1);
    expect(larger).toBeLessThan(1.5);
    expect(scaleByWheel(larger, 100, false)).toBeCloseTo(1);
  });

  it('stays between the whole image and eight times its size', () => {
    expect(scaleByWheel(1, 300, false)).toBe(1);
    expect(scaleByWheel(7.9, -5000, false)).toBe(8);
  });

  it('reacts more strongly to the small steps of a trackpad pinch', () => {
    expect(scaleByWheel(1, -10, true)).toBeGreaterThan(scaleByWheel(1, -10, false));
  });
});

describe('dismissing', () => {
  it.each([
    [1, false],
    [0.9, false],
    [0.79, true],
    [0.4, true],
  ])('at a scale of %f: %s', (scale, expected) => {
    expect(isPinchedAway(scale)).toBe(expected);
  });

  it.each<[string, Point, number, boolean]>([
    ['a long swipe down', { x: 20, y: 200 }, 0, true],
    ['a short and fast one', { x: 0, y: 40 }, 1.2, true],
    ['a short and slow one', { x: 0, y: 40 }, 0.1, false],
    ['a twitch', { x: 0, y: 10 }, 3, false],
    ['a swipe up', { x: 0, y: -300 }, 2, false],
    ['a swipe to the side', { x: 300, y: 150 }, 2, false],
  ])('%s', (_, offset, speed, expected) => {
    expect(isSwipedAway(offset, speed, PHONE.height)).toBe(expected);
  });
});
