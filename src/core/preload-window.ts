/** The first and the last page on the screen, counted from 0. */
export interface VisiblePages {
  readonly first: number;
  readonly last: number;
}

export interface PreloadPlan {
  /** Every page that may be in memory, the most urgent one first. */
  wanted: number[];
  /** Pages in memory that have to go. */
  evict: number[];
}

/** How many pages may be in memory at once: the current one, one behind it and two ahead. */
export const MAX_LIVE_PAGES = 4;
/** With two pages side by side: the pairs before and after the current one. */
export const MAX_LIVE_PAGES_TWO_UP = 6;

/**
 * Decides which pages stay in memory. Without spreads that is `[i - 1, i, i + 1, i + 2]`.
 *
 * A strip of very flat pages may show more than four at once. Then exactly the visible ones stay,
 * because anything less would leave holes on the screen.
 */
export function planPreload(
  { first, last }: VisiblePages,
  pageCount: number,
  live: Iterable<number>,
  { isTwoUp = false }: { isTwoUp?: boolean } = {},
): PreloadPlan {
  const isCrowded = last - first + 1 >= MAX_LIVE_PAGES;
  const start = isTwoUp ? first - 2 : isCrowded ? first : first - 1;
  const end = isTwoUp ? last + 2 : isCrowded ? last : first + 2;

  const wanted: number[] = [];
  const add = (from: number, to: number) => {
    for (let page = Math.max(0, from); page <= Math.min(pageCount - 1, to); page += 1) {
      wanted.push(page);
    }
  };
  add(first, last);
  add(last + 1, end);
  add(start, first - 1);
  return { wanted, evict: Array.from(live).filter((page) => !wanted.includes(page)) };
}
