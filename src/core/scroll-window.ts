/**
 * Continuous scrolling keeps only the chapters around the reader on the page. These functions
 * decide which ones, and what part of the book is visible. All lengths are pixels.
 */
export interface StackedChapter {
  /** Position in the reading order of the book. */
  index: number;
  /** Distance from the start of the first chapter on the page. */
  top: number;
  height: number;
}

export interface VisibleArea {
  top: number;
  height: number;
}

export interface WindowPlan {
  /** The side on which the next chapter is needed. */
  load: 'before' | 'after' | null;
  /** Chapters that are too far away to keep. */
  drop: number[];
}

/** Text that should be ready above and below the visible area, in screens. */
const READY_SCREENS = 2;
/** A chapter is dropped only if this much stays, so that it is not needed again right away. */
const KEPT_SCREENS = 3;

/**
 * `chapters` are the ones on the page, from top to bottom. A visible chapter always has its
 * neighbours ready. Changing something above the reader means correcting the scroll position, so
 * while the text is `moving`, that happens only if the reader is about to run out of text.
 */
export function planScrollWindow(
  chapters: readonly StackedChapter[],
  view: VisibleArea,
  more: { before: boolean; after: boolean },
  moving: boolean,
): WindowPlan {
  const first = chapters[0];
  const last = chapters.at(-1);
  if (!first || !last) return { load: null, drop: [] };

  const viewEnd = view.top + view.height;
  const above = (chapter: StackedChapter) => view.top - chapter.top;
  const below = (chapter: StackedChapter) => chapter.top + chapter.height - viewEnd;
  const isVisible = ({ top, height }: StackedChapter) => top < viewEnd && top + height > view.top;
  const ready = READY_SCREENS * view.height;
  const kept = KEPT_SCREENS * view.height;

  const needsAfter = more.after && (isVisible(last) || below(last) < ready);
  const needsBefore = more.before && (isVisible(first) || above(first) < ready);
  const mayChangeAbove = !moving || above(first) < view.height;

  const drop: number[] = [];
  let start = 0;
  let end = chapters.length - 1;
  // The next chapter inwards has to be out of sight, too: it is the neighbour that must stay.
  for (let inner = chapters[end - 1]; inner; inner = chapters[end - 1]) {
    if (inner.top < viewEnd || below(inner) < kept) break;
    drop.push(chapters[end]?.index ?? -1);
    end -= 1;
  }
  for (let inner = chapters[start + 1]; inner && !moving; inner = chapters[start + 1]) {
    if (inner.top + inner.height > view.top || above(inner) < kept) break;
    drop.push(chapters[start]?.index ?? -1);
    start += 1;
  }

  return { load: needsAfter ? 'after' : needsBefore && mayChangeAbove ? 'before' : null, drop };
}

/**
 * Describes the visible area as a part of the chapter `index`: `fraction` is where it starts and
 * `size` how far it reaches, both relative to the length of that chapter. Following chapters
 * that are visible as well count towards `size`, converted with `lengthOf`, their length in the
 * file. Otherwise a short last chapter could never be read to its end.
 */
export function describeVisiblePart(
  chapters: readonly StackedChapter[],
  view: VisibleArea,
  index: number,
  lengthOf: (index: number) => number,
): { fraction: number; size: number } {
  const viewEnd = view.top + view.height;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const position = ({ top, height }: StackedChapter, y: number) =>
    height > 0 ? clamp((y - top) / height) : 1;

  const current = chapters.find((chapter) => chapter.index === index);
  if (!current) return { fraction: 0, size: 0 };
  const fraction = position(current, view.top);
  let size = position(current, viewEnd) - fraction;

  const ownLength = lengthOf(index);
  if (ownLength > 0) {
    for (const chapter of chapters) {
      if (chapter.index <= index || chapter.top >= viewEnd) continue;
      size += (position(chapter, viewEnd) * lengthOf(chapter.index)) / ownLength;
    }
  }
  return { fraction, size };
}
