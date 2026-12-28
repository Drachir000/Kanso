/**
 * Decides what a reader may see of a series: everything up to where they are, and nothing after
 * it. The database applies the same rule, but only knows where a paragraph starts. So every single
 * match has to pass this one as well.
 */

export interface StoryPosition {
  bookId: string;
  /** Null for a book that belongs to no series. */
  seriesId: string | null;
  /** The volume, which may be fractional. Null if nobody knows it. */
  seriesIndex: number | null;
  /** Counted from 0. */
  chapterIndex: number;
  /** Characters from the start of the chapter. */
  charOffset: number;
}

export const MAX_LISTED_MENTIONS = 5;

/** Whether the reader has already passed `candidate` when they are at `cursor`. */
export function isWithinSpoilerBoundary(candidate: StoryPosition, cursor: StoryPosition): boolean {
  if (candidate.seriesId !== cursor.seriesId) return false;
  if (candidate.bookId === cursor.bookId) {
    return (
      candidate.chapterIndex < cursor.chapterIndex ||
      (candidate.chapterIndex === cursor.chapterIndex && candidate.charOffset <= cursor.charOffset)
    );
  }
  if (cursor.seriesId === null) return false;
  // Without both numbers, nobody can tell which volume comes first. In a comparison, JavaScript
  // would treat null as 0.
  if (candidate.seriesIndex === null || cursor.seriesIndex === null) return false;
  return candidate.seriesIndex < cursor.seriesIndex;
}

export function compareStoryPositions(a: StoryPosition, b: StoryPosition): number {
  return (
    (a.seriesIndex ?? 0) - (b.seriesIndex ?? 0) ||
    a.chapterIndex - b.chapterIndex ||
    a.charOffset - b.charOffset
  );
}

/** The first mentions in the order of the story. Leaves out everything behind the cursor. */
export function rankFirstMentions<Match extends StoryPosition>(
  matches: readonly Match[],
  cursor: StoryPosition,
): { earliest: Match | null; firstFive: Match[] } {
  const firstFive = matches
    .filter((match) => isWithinSpoilerBoundary(match, cursor))
    .sort(compareStoryPositions)
    .slice(0, MAX_LISTED_MENTIONS);
  return { earliest: firstFive[0] ?? null, firstFive };
}
