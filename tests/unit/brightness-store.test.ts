// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import { brightnessDrag, useBrightnessStore, watchBrightness } from '@/store/brightness-store';
import { useSettingsStore } from '@/store/settings-store';

const device = vi.hoisted(() => ({
  isAndroid: vi.fn(() => true),
  getScreenBrightness: vi.fn<() => Promise<number>>(),
  setScreenBrightness: vi.fn<(value: number) => Promise<void>>(),
  hidden: new Set<() => void>(),
  shown: new Set<() => void>(),
}));
vi.mock('@/services/system-service', () => {
  const listenTo = (listeners: Set<() => void>) => (listener: () => void) => {
    listeners.add(listener);
    return Promise.resolve(() => void listeners.delete(listener));
  };
  return {
    ...device,
    onAppHidden: listenTo(device.hidden),
    onAppShown: listenTo(device.shown),
  };
});
vi.mock('@/services/settings-service', () => ({ saveSetting: () => Promise.resolve() }));
vi.mock('@/services/font-service', () => ({}));

const HEIGHT = 1000;
const sent = () => device.setScreenBrightness.mock.calls.map(([value]) => value);
const state = () => useBrightnessStore.getState();
/** Until all messages have arrived. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
let stop: () => void;

beforeEach(() => {
  device.isAndroid.mockReturnValue(true);
  device.getScreenBrightness.mockResolvedValue(0.5);
  device.setScreenBrightness.mockResolvedValue(undefined);
  Object.assign(window, { innerWidth: 412, innerHeight: HEIGHT });
  useSettingsStore.getState().hydrate(DEFAULT_APP_SETTINGS);
  stop = watchBrightness();
});

afterEach(async () => {
  brightnessDrag.onEnd();
  stop();
  await settle();
  device.setScreenBrightness.mockClear();
});

async function drag(...movedUp: number[]): Promise<void> {
  brightnessDrag.onStart();
  await settle();
  for (const distance of movedUp) brightnessDrag.onMove(distance);
  await settle();
  brightnessDrag.onEnd();
}

describe('a drag', () => {
  it('starts from the brightness of the screen, and goes on from the last one', async () => {
    await drag(80);
    expect(state().level).toBeCloseTo(0.6);
    await drag(-160);
    expect(state().level).toBeCloseTo(0.4);
    expect(sent().at(-1)).toBeCloseTo(0.4);
    // Only asked once. After that, the reader has decided.
    expect(device.getScreenBrightness).toHaveBeenCalledTimes(1);
  });

  it.each([
    [true, 0.5],
    [false, 1],
  ])('starts somewhere sensible if nobody knows (Android: %s)', async (isAndroid, expected) => {
    device.isAndroid.mockReturnValue(isAndroid);
    device.getScreenBrightness.mockResolvedValue(-1);
    await drag();
    expect(state().level).toBe(expected);
  });

  it('shows the value only as long as the finger is there', async () => {
    brightnessDrag.onStart();
    await settle();
    expect(state().isAdjusting).toBe(true);
    brightnessDrag.onEnd();
    expect(state().isAdjusting).toBe(false);
  });

  it('changes nothing if the finger was gone before the device answered', async () => {
    let answer: (value: number) => void = () => undefined;
    device.getScreenBrightness.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    brightnessDrag.onStart();
    brightnessDrag.onMove(100);
    brightnessDrag.onEnd();
    answer(0.5);
    await settle();
    expect(state().level).toBeNull();
    expect(sent()).toEqual([]);
  });

  it('sends one value at a time, and only the latest of those that had to wait', async () => {
    let arrive: () => void = () => undefined;
    device.setScreenBrightness.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    brightnessDrag.onStart();
    await settle();
    for (const distance of [8, 16, 24, 400]) brightnessDrag.onMove(distance);
    expect(sent()).toHaveLength(1);
    arrive();
    await settle();
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toBe(1);
  });

  it('is only possible if the reader wants it', async () => {
    expect(brightnessDrag.accepts(50, false)).toBe(true);
    expect(brightnessDrag.accepts(10, false)).toBe(false);
    expect(brightnessDrag.accepts(200, false)).toBe(false);
    await useSettingsStore.getState().change('brightnessGesture', false);
    expect(brightnessDrag.accepts(50, false)).toBe(false);
  });
});

describe('the brightness of the system comes back', () => {
  it('when the book is closed', async () => {
    await drag(80);
    stop();
    await settle();
    expect(sent().at(-1)).toBe(-1);
    expect(state().level).toBeNull();
    expect([device.hidden.size, device.shown.size]).toEqual([0, 0]);
  });

  it('while another app is on the screen', async () => {
    await drag(80);
    device.hidden.forEach((listener) => listener());
    await settle();
    expect(sent().at(-1)).toBe(-1);
    device.shown.forEach((listener) => listener());
    await settle();
    expect(sent().at(-1)).toBeCloseTo(0.6);
  });

  it('when the gesture is turned off, since nothing else could change it', async () => {
    await drag(80);
    await useSettingsStore.getState().change('brightnessGesture', false);
    await settle();
    expect(sent().at(-1)).toBe(-1);
  });

  it('but is never touched if nobody has changed it', async () => {
    device.hidden.forEach((listener) => listener());
    device.shown.forEach((listener) => listener());
    stop();
    await settle();
    expect(sent()).toEqual([]);
  });
});
