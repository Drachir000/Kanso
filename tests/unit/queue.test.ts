import { expect, it } from 'vitest';
import { createPool } from '@/core/queue';

it('lets only so many calls run at the same time, and goes on after a failure', async () => {
  const inPool = createPool(2);
  let running = 0;
  let most = 0;
  const started: number[] = [];
  const call = (number: number) =>
    inPool(async () => {
      started.push(number);
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      if (number === 1) throw new Error('Failed');
      return number;
    });
  const results = await Promise.allSettled([0, 1, 2, 3, 4].map(call));
  expect(most).toBe(2);
  expect(started).toEqual([0, 1, 2, 3, 4]);
  expect(results.map((result) => (result.status === 'fulfilled' ? result.value : 'x'))).toEqual([
    0,
    'x',
    2,
    3,
    4,
  ]);
  expect(await call(5)).toBe(5);
});
