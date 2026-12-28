import type { EpochMs } from './types';

/** Date and time as usual on this device, such as `Dec 28, 2026, 2:30 PM`. */
export const formatDateTime = (time: EpochMs): string =>
  new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
