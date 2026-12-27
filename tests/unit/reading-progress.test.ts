import { describe, expect, it } from 'vitest';
import { toHex } from '@/core/hex';
import { clampFraction, clampPercent, formatPercent, readStatusFor } from '@/core/reading-progress';

describe('reading progress', () => {
  it('keeps values in range, even if a book has no measurable length', () => {
    expect([-1, 0, 42.5, 101, NaN, Infinity].map(clampPercent)).toEqual([0, 0, 42.5, 100, 0, 0]);
    expect([-0.1, 0.5, 1.5, NaN].map(clampFraction)).toEqual([0, 0.5, 1, 0]);
  });

  it('shows whole percents and reaches 100% only at the end', () => {
    expect([0, 0.29 * 100, 55.4, 99.9, 100].map(formatPercent)).toEqual([
      '0%',
      '29%',
      '55%',
      '99%',
      '100%',
    ]);
  });

  it.each([
    [0, 'unread'],
    [0.1, 'reading'],
    [98.9, 'reading'],
    [99, 'finished'],
    [100, 'finished'],
  ])('%d %% counts as %s', (percent, status) => {
    expect(readStatusFor(percent)).toBe(status);
  });
});

it('formats bytes as lower-case hex with leading zeros', () => {
  expect(toHex(new Uint8Array([0, 10, 255]))).toBe('000aff');
});
