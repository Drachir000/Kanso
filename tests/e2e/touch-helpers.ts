import type { Page } from '@playwright/test';

export interface Finger {
  x: number;
  y: number;
}

/**
 * Real touches with any number of fingers, which Playwright has no method for. Every step says
 * where the fingers are. They come down one after the other and leave at the same time.
 */
export async function touch(page: Page, steps: Finger[][], stepMs = 16): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', fingers: Finger[]) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: fingers.map(({ x, y }, id) => ({ x, y, id })),
    });
  const [first = [], ...moves] = steps;
  for (let count = 1; count <= first.length; count += 1) {
    await send('touchStart', first.slice(0, count));
  }
  for (const fingers of moves) {
    await page.waitForTimeout(stepMs);
    await send('touchMove', fingers);
  }
  await send('touchEnd', []);
  await client.detach();
}

const STEPS = 10;

/** Two fingers next to each other whose distance changes from `from` to `to` around a point. */
export function pinch(center: Finger, from: number, to: number): Finger[][] {
  return Array.from({ length: STEPS + 1 }, (_, step) => {
    const half = (from + ((to - from) * step) / STEPS) / 2;
    return [
      { x: center.x - half, y: center.y },
      { x: center.x + half, y: center.y },
    ];
  });
}

export function drag(from: Finger, to: Finger): Finger[][] {
  return Array.from({ length: STEPS + 1 }, (_, step) => [
    {
      x: from.x + ((to.x - from.x) * step) / STEPS,
      y: from.y + ((to.y - from.y) * step) / STEPS,
    },
  ]);
}
