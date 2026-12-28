import { compareCfi } from './cfi';
import { HIGHLIGHT_COLOR_NAMES } from './highlight-colors';
import { pageLabel } from './navigation-history';
import type { Bookmark, EpochMs, Highlight } from './types';

export function compareHighlights(a: Highlight, b: Highlight): number {
  return (
    a.chapterIndex - b.chapterIndex ||
    compareCfi(a.cfiRange, b.cfiRange) ||
    a.createdAt - b.createdAt
  );
}

export function compareBookmarks(a: Bookmark, b: Bookmark): number {
  return (
    (a.pageIndex ?? 0) - (b.pageIndex ?? 0) ||
    compareCfi(a.locationCfi ?? '', b.locationCfi ?? '') ||
    a.createdAt - b.createdAt
  );
}

/**
 * The label of a bookmark, or else its chapter or page. `place` is empty if it would only repeat
 * the name.
 */
export function describeBookmark(
  bookmark: Pick<Bookmark, 'label' | 'chapterTitle' | 'pageIndex'>,
): { name: string; place: string } {
  const { pageIndex } = bookmark;
  const place = pageIndex === null ? bookmark.chapterTitle.trim() : pageLabel(pageIndex);
  const name = bookmark.label.trim() || place || 'Bookmark';
  return { name, place: place === name ? '' : place };
}

interface AnnotationExport {
  title: string;
  author?: string;
  highlights: readonly Highlight[];
  bookmarks?: readonly Bookmark[];
  /** Depends on the language and time zone of the device. */
  formatDate: (time: EpochMs) => string;
}

/** Characters that mean something in Markdown wherever they are. */
const ALWAYS_SPECIAL = /[\\`*~]/g;
/** `snake_case` is safe, `_this_` is not. */
const EMPHASIS = /(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu;
/** `[1]` is safe, `[1](x)` and `[1]: x` are links. */
const LINK_TEXT = /\](?=[([:])/g;
const HTML_TAG = /<(?=[a-z/!?])/gi;
const HTML_ENTITY = /&(?=#?\w+;)/g;
/** Headings, quotes, lists and lines. */
const BLOCK_START = /^(#{1,6}(?=\s|$)|>|[-+](?=\s|$)|[-=](?=[-=\s]*$)|\|)/;
const NUMBERED_LIST = /^(\d+)([.)])(?=\s|$)/;

const escapeInline = (text: string) =>
  text
    .replace(ALWAYS_SPECIAL, '\\$&')
    .replace(EMPHASIS, '\\_')
    .replace(LINK_TEXT, '\\]')
    .replace(HTML_TAG, '\\<')
    .replace(HTML_ENTITY, '\\&');

/** Spaces at the start would turn a line into code. */
const escapeLine = (line: string) =>
  escapeInline(line.trim()).replace(BLOCK_START, '\\$1').replace(NUMBERED_LIST, '$1\\$2');

const toLines = (text: string) => text.split(/\r\n?|\n/).map(escapeLine);
const toOneLine = (text: string) => escapeLine(text.replace(/\s+/g, ' '));

/** Every line of the text becomes a paragraph of the quote. */
const quote = (text: string) =>
  toLines(text)
    .filter((line) => line !== '')
    .map((line) => `> ${line}`)
    .join('\n>\n');

/** Two spaces keep the line breaks that the reader typed. */
const keepLineBreaks = (text: string) =>
  toLines(text.trim())
    .join('  \n')
    .replace(/(?: {2}\n){2,}/g, '\n\n');

function formatHighlight(highlight: Highlight, formatDate: AnnotationExport['formatDate']) {
  const note = highlight.note.trim();
  const color = HIGHLIGHT_COLOR_NAMES[highlight.color];
  return [
    quote(highlight.selectedText),
    ...(note ? [`**Note:** ${keepLineBreaks(note)}`] : []),
    `*${color} · ${escapeInline(formatDate(highlight.createdAt))}*`,
  ].join('\n\n');
}

function formatBookmark(bookmark: Bookmark, formatDate: AnnotationExport['formatDate']) {
  const { name, place } = describeBookmark(bookmark);
  const details = [
    ...(place ? [toOneLine(place)] : []),
    escapeInline(formatDate(bookmark.createdAt)),
  ].join(', ');
  const text = toOneLine(bookmark.excerpt);
  return `- **${toOneLine(name)}** (${details})${text ? `: “${text}”` : ''}`;
}

/** All highlights and bookmarks of a book as a Markdown document, in reading order. */
export function exportAnnotationsToMarkdown({
  title,
  author = '',
  highlights,
  bookmarks = [],
  formatDate,
}: AnnotationExport): string {
  const blocks = [`# ${toOneLine(title) || 'Untitled'}`];
  if (author.trim()) blocks.push(`By ${toOneLine(author)}`);
  if (highlights.length + bookmarks.length === 0) blocks.push('No highlights or bookmarks yet.');

  if (highlights.length > 0) blocks.push('## Highlights');
  let previous: Highlight | null = null;
  for (const highlight of [...highlights].sort(compareHighlights)) {
    // Long chapters are often split into several files, which share one title.
    const isNewChapter =
      previous?.chapterTitle !== highlight.chapterTitle ||
      (!highlight.chapterTitle && previous.chapterIndex !== highlight.chapterIndex);
    if (isNewChapter) blocks.push(`### ${toOneLine(highlight.chapterTitle) || 'Untitled chapter'}`);
    blocks.push(formatHighlight(highlight, formatDate));
    previous = highlight;
  }

  if (bookmarks.length > 0) {
    const entries = [...bookmarks].sort(compareBookmarks);
    blocks.push(
      '## Bookmarks',
      entries.map((bookmark) => formatBookmark(bookmark, formatDate)).join('\n'),
    );
  }
  return `${blocks.join('\n\n')}\n`;
}
