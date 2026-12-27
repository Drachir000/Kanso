import type { VisiblePages } from '@/core/preload-window';

/** The numbers of the pages on the screen, such as `7` or `2–3`. */
export const describePages = ({ first, last }: VisiblePages): string =>
  first === last ? `${first + 1}` : `${first + 1}–${last + 1}`;
