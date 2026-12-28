import { describe, expect, it } from 'vitest';
import {
  clampBrightness,
  draggedBrightness,
  isInBrightnessStrip,
  judgeDrag,
  MIN_BRIGHTNESS,
} from '@/core/brightness-gesture';

describe('the strip along the left side', () => {
  const phone = { width: 412, insetLeft: 0, isMouse: false };

  it.each([
    ['the edge, where Android goes back', 0, false],
    ['the widest setting of that gesture', 31, false],
    ['the start of the strip', 32, true],
    ['the end of the strip', 64, true],
    ['the text', 65, false],
    ['the right side', 400, false],
  ])('%s', (_name, x, expected) => {
    expect(isInBrightnessStrip(x, phone)).toBe(expected);
  });

  it('starts behind the camera when the phone lies on its side', () => {
    const onItsSide = { width: 915, insetLeft: 48, isMouse: false };
    expect([60, 79, 80, 144, 145].map((x) => isInBrightnessStrip(x, onItsSide))).toEqual([
      false,
      false,
      true,
      true,
      false,
    ]);
  });

  it('stays narrow in a wide window', () => {
    const wide = { width: 1920, insetLeft: 0, isMouse: false };
    expect([96, 97].map((x) => isInBrightnessStrip(x, wide))).toEqual([true, false]);
  });

  it('reaches to the edge for a mouse, which cannot go back like that', () => {
    expect(isInBrightnessStrip(0, { ...phone, isMouse: true })).toBe(true);
    expect(isInBrightnessStrip(-1, { ...phone, isMouse: true })).toBe(false);
  });
});

describe('what a drag means', () => {
  it.each([
    ['a tap that trembles', 3, -5, 'undecided'],
    ['almost enough', 0, 7.9, 'undecided'],
    ['straight up', 0, -8, 'vertical'],
    ['down, a little to the side', 10, 40, 'vertical'],
    ['exactly at the limit', 20, 30, 'other'],
    ['diagonal', 20, 20, 'other'],
    ['a swipe to the next page', -60, 10, 'other'],
    ['a swipe from the edge to go back', 40, 0, 'other'],
  ])('%s', (_name, x, y, expected) => {
    expect(judgeDrag(x, y)).toBe(expected);
  });
});

describe('the brightness', () => {
  it('follows the finger from where it is', () => {
    expect(draggedBrightness(0.5, 0, 800)).toBe(0.5);
    expect(draggedBrightness(0.5, 64, 800)).toBeCloseTo(0.6);
    expect(draggedBrightness(0.5, -64, 800)).toBeCloseTo(0.4);
  });

  it('stays between almost dark and full', () => {
    expect(draggedBrightness(0.5, 5000, 800)).toBe(1);
    expect(draggedBrightness(0.5, -5000, 800)).toBe(MIN_BRIGHTNESS);
    expect(MIN_BRIGHTNESS).toBe(0.02);
    expect([-1, 0, 0.3, 2, NaN].map(clampBrightness)).toEqual([0.02, 0.02, 0.3, 1, 1]);
    expect(draggedBrightness(0.4, 50, 0)).toBe(0.4);
  });

  it('needs less than the whole screen from one end to the other', () => {
    expect(draggedBrightness(0, 640, 800)).toBe(1);
  });
});
