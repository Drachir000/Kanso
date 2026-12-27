import type { ReadStatus } from './types';

/** The last pages of a book are often adverts or notes, so 99 % already counts as read. */
const FINISHED_PERCENT = 99;

const clamp = (value: number, max: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;

export const clampFraction = (value: number): number => clamp(value, 1);

export const clampPercent = (value: number): number => clamp(value, 100);

/** Rounds down, so 100% always means the very end. */
export const formatPercent = (value: number): string =>
  // Fractions such as 0.29 * 100 end up slightly below the whole number.
  `${Math.floor(clampPercent(value) + 1e-6)}%`;

/** Follows the position both ways, so a short look at the last page does not finish a book. */
export function readStatusFor(percent: number): ReadStatus {
  if (percent >= FINISHED_PERCENT) return 'finished';
  return percent > 0 ? 'reading' : 'unread';
}
