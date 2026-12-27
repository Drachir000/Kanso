// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectComicGestures } from '@/components/reader/comic-gestures';

const onTap = vi.fn();
const onZoom = vi.fn();
let isIgnored = false;
let area: HTMLElement;
let page: HTMLElement;
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  onTap.mockReset();
  onZoom.mockReset();
  isIgnored = false;
  area = document.createElement('div');
  page = document.createElement('div');
  page.dataset['page'] = '3';
  area.append(page);
  document.body.append(area);
  stop = detectComicGestures(area, { onTap, onZoom, isIgnored: () => isIgnored });
});

afterEach(() => {
  stop();
  area.remove();
  vi.useRealTimers();
});

/** jsdom has no `PointerEvent`. */
function pointer(type: string, x: number, y: number, more: object = {}): void {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    isPrimary: { value: true },
    timeStamp: { value: Date.now() },
    ...Object.fromEntries(
      Object.entries(more).map(([key, value]) => [key, { value: value as unknown }]),
    ),
  });
  page.dispatchEvent(event);
}

function tap(x: number, y = 100): void {
  pointer('pointerdown', x, y);
  vi.advanceTimersByTime(50);
  pointer('pointerup', x, y);
}

describe('detectComicGestures', () => {
  it('reports a tap once a second one is ruled out', () => {
    tap(20);
    vi.advanceTimersByTime(199);
    expect(onTap).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onTap.mock.calls).toEqual([[{ x: 20, y: 100 }]]);
    expect(onZoom).not.toHaveBeenCalled();
  });

  it('reports a double tap as nothing else', () => {
    tap(20);
    vi.advanceTimersByTime(150);
    tap(30);
    vi.advanceTimersByTime(1000);
    expect(onZoom.mock.calls).toEqual([[page]]);
    expect(onTap).not.toHaveBeenCalled();
  });

  it('waits for the second finger to lift, however long the first pause was', () => {
    tap(20);
    vi.advanceTimersByTime(190);
    pointer('pointerdown', 20, 100);
    vi.advanceTimersByTime(300);
    expect(onTap).not.toHaveBeenCalled();
    pointer('pointerup', 20, 100);
    expect(onZoom).toHaveBeenCalledTimes(1);
  });

  it('counts quick taps on both sides as two single ones', () => {
    tap(20);
    tap(380);
    expect(onTap.mock.calls).toEqual([[{ x: 20, y: 100 }]]);
    vi.advanceTimersByTime(200);
    expect(onTap).toHaveBeenLastCalledWith({ x: 380, y: 100 });
    expect(onZoom).not.toHaveBeenCalled();
  });

  it('turns two pages for two slow taps', () => {
    tap(20);
    vi.advanceTimersByTime(250);
    tap(20);
    vi.advanceTimersByTime(250);
    expect(onTap).toHaveBeenCalledTimes(2);
  });

  it.each<[string, () => void]>([
    [
      'a drag',
      () => {
        pointer('pointerdown', 20, 100);
        pointer('pointerup', 40, 100);
      },
    ],
    [
      'a swipe that the browser took over',
      () => {
        pointer('pointerdown', 20, 100);
        pointer('pointercancel', 60, 100);
      },
    ],
    [
      'a long press',
      () => {
        pointer('pointerdown', 20, 100);
        vi.advanceTimersByTime(600);
        pointer('pointerup', 20, 100);
      },
    ],
    [
      'another mouse button',
      () => {
        pointer('pointerdown', 20, 100, { button: 2 });
        pointer('pointerup', 20, 100, { button: 2 });
      },
    ],
    [
      'a second finger',
      () => {
        pointer('pointerdown', 20, 100);
        pointer('pointerdown', 90, 100, { isPrimary: false, pointerId: 2 });
        pointer('pointerup', 20, 100);
      },
    ],
  ])('ignores %s', (_, gesture) => {
    gesture();
    vi.advanceTimersByTime(1000);
    expect(onTap).not.toHaveBeenCalled();
    expect(onZoom).not.toHaveBeenCalled();
  });

  it('ignores a tap that only stops the pages from moving', () => {
    isIgnored = true;
    pointer('pointerdown', 200, 100);
    isIgnored = false;
    pointer('pointerup', 200, 100);
    vi.advanceTimersByTime(1000);
    expect(onTap).not.toHaveBeenCalled();
  });

  it('opens the page below two fingers that spread, without a tap', () => {
    const touch = (type: string, ...xs: number[]) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const touches = xs.map((x) => ({ screenX: x, screenY: 100, target: page }));
      Object.defineProperty(event, 'touches', { value: touches });
      page.dispatchEvent(event);
    };
    pointer('pointerdown', 100, 100);
    touch('touchstart', 100, 140);
    touch('touchmove', 90, 150);
    expect(onZoom.mock.calls).toEqual([[page]]);
    pointer('pointerup', 100, 100);
    touch('touchend');
    vi.advanceTimersByTime(1000);
    expect(onTap).not.toHaveBeenCalled();
  });

  it('forgets a waiting tap when it is detached', () => {
    tap(20);
    stop();
    vi.advanceTimersByTime(1000);
    expect(onTap).not.toHaveBeenCalled();
  });
});
