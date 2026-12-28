import { getAdapters } from '@/adapters';
import type { SQLValue } from '@/adapters/database/types';
import {
  cutAfterSentence,
  extractContext,
  extractSnippet,
  findMatches,
  isTooShortForIndex,
  normalizeQuery,
  toFtsQuery,
  toPlainTerms,
  type Excerpt,
  type TextMatch,
} from '@/core/search-text';
import {
  isWithinSpoilerBoundary,
  rankFirstMentions,
  type StoryPosition,
} from '@/core/spoiler-guard';
import type { BookFormat } from '@/core/types';
import { bookIndexer } from './index-service';

export type { Excerpt } from '@/core/search-text';

/** Whether a book can be searched. */
export type SearchState =
  | 'ready'
  /** Its text is still being read, so something may be missing. */
  | 'pending'
  /** Its text could not be read. */
  | 'failed'
  /** Only EPUB files can be searched. */
  | 'unsupported';

interface Found {
  chapterIndex: number;
  chapterTitle: string;
  /** Characters from the start of the chapter. */
  charOffset: number;
  length: number;
  /** Where its paragraph starts. */
  locationCfi: string | null;
  excerpt: Excerpt;
}

export type SearchHit = Found;

export interface BookSearch {
  state: SearchState;
  /** In reading order. */
  hits: SearchHit[];
  /** There are more, which are left out. */
  isCapped: boolean;
}

export interface Mention extends Found, StoryPosition {
  bookTitle: string;
  /** This is the place that the reader asked about. */
  isHere: boolean;
}

export interface FirstMention {
  /** With two to three sentences around it. */
  earliest: Mention | null;
  /** With a short piece of text each. Starts with the earliest one. */
  firstFive: Mention[];
  /** How often the term occurs before the current place. */
  totalEarlierCount: number;
  /** `totalEarlierCount` is only the least that there is. */
  isCapped: boolean;
  /** Books whose text was searched, including this one. */
  searchedBookCount: number;
  /** Books that are still being read. Asking again later may find an earlier mention. */
  pendingIndexCount: number;
  /** Earlier volumes that cannot be searched at all. */
  unsearchableBookCount: number;
}

export const MAX_HITS = 300;
export const MAX_COUNTED_MENTIONS = 1000;
const PAGE_SIZE = 1000;
/** On each side. Each paragraph has at least one sentence. */
const CONTEXT_PARAGRAPHS = 2;

interface ChunkRow {
  book_id: string;
  chapter_index: number;
  chapter_title: string;
  paragraph_index: number;
  char_offset: number;
  location_cfi: string | null;
  text_content: string;
}

interface BookRow {
  id: string;
  title: string;
  format: BookFormat;
  series_id: string | null;
  series_index: number | null;
  fts_indexed: number;
}

interface Condition {
  sql: string;
  params: SQLValue[];
}

/** `from` contains the text of all books, reduced to paragraphs that contain the term. */
function matchTerm(term: string, asName: boolean): { from: string; condition: Condition } {
  if (!isTooShortForIndex(term)) {
    return {
      from: 'book_text_fts JOIN book_chunks ON book_chunks.id = book_text_fts.rowid',
      condition: { sql: 'book_text_fts MATCH ?', params: [toFtsQuery(term)] },
    };
  }
  const terms = toPlainTerms(term);
  const contains = terms.map(() => 'INSTR(LOWER(text_content), LOWER(?)) > 0').join(' OR ');
  const condition: Condition = { sql: `(${contains})`, params: terms };
  // "al" is in almost every paragraph, but rarely a word of its own. This only saves work, since
  // every single match is checked afterwards.
  if (asName && /^[a-z\d]+$/i.test(term)) {
    condition.sql += ` AND ' ' || LOWER(text_content) || ' ' GLOB ?`;
    condition.params.push(`*[^a-z0-9]${term.toLowerCase()}[^a-z0-9]*`);
  }
  return { from: 'book_chunks', condition };
}

function describeState(book: BookRow | undefined): SearchState {
  if (!book || book.format !== 'epub') return 'unsupported';
  if (book.fts_indexed === 1) return 'ready';
  return bookIndexer.hasFailed(book.id) ? 'failed' : 'pending';
}

const SELECT_BOOKS = 'SELECT id, title, format, series_id, series_index, fts_indexed FROM books';

async function findBook(bookId: string): Promise<BookRow | undefined> {
  const [book] = await getAdapters().database.query<BookRow>(`${SELECT_BOOKS} WHERE id = ?`, [
    bookId,
  ]);
  return book;
}

function toFound(row: ChunkRow, match: TextMatch, text: string): Found {
  return {
    chapterIndex: row.chapter_index,
    chapterTitle: row.chapter_title,
    charOffset: row.char_offset + match.start,
    length: match.length,
    locationCfi: row.location_cfi,
    excerpt: extractSnippet(text, match),
  };
}

/** Finds all places in one book, including those that the reader has not reached yet. */
export async function searchInBook(bookId: string, query: string): Promise<BookSearch> {
  const term = normalizeQuery(query);
  // Asked first. If the book gets ready in the meantime, that only means one more search.
  const state = describeState(await findBook(bookId));
  if (term === '' || state === 'unsupported') return { state, hits: [], isCapped: false };

  const { from, condition } = matchTerm(term, false);
  const rows = await getAdapters().database.query<ChunkRow>(
    `SELECT book_chunks.* FROM ${from}
     WHERE ${condition.sql} AND book_id = ?
     ORDER BY chapter_index, char_offset
     LIMIT ?`,
    [...condition.params, bookId, MAX_HITS + 1],
  );
  const hits = rows.flatMap((row) =>
    findMatches(row.text_content, term).map((match) => toFound(row, match, row.text_content)),
  );
  return { state, hits: hits.slice(0, MAX_HITS), isCapped: hits.length > MAX_HITS };
}

/**
 * Finds out where a name or term came up first, in this book and in earlier volumes of its series.
 * Nothing behind `cursor` ever gets into the result, not even as part of the text around a match.
 */
export async function findFirstMention({
  bookId,
  term: query,
  cursor: place,
}: {
  bookId: string;
  term: string;
  /** Where the reader is, or where the term is that they have selected. */
  cursor: Pick<StoryPosition, 'chapterIndex' | 'charOffset'>;
}): Promise<FirstMention> {
  const result: FirstMention = {
    earliest: null,
    firstFive: [],
    totalEarlierCount: 0,
    isCapped: false,
    searchedBookCount: 0,
    pendingIndexCount: 0,
    unsearchableBookCount: 0,
  };
  const term = normalizeQuery(query);
  const book = await findBook(bookId);
  if (term === '' || !book) return result;
  const cursor: StoryPosition = {
    bookId,
    seriesId: book.series_id,
    seriesIndex: book.series_index,
    ...place,
  };

  const books = [book, ...(await findEarlierVolumes(book))];
  const states = books.map((candidate) => ({ candidate, state: describeState(candidate) }));
  const pending = states.filter(({ state }) => state === 'pending');
  if (pending.length > 0)
    bookIndexer.start({ first: pending.map(({ candidate }) => candidate.id) });
  result.pendingIndexCount = pending.length;
  result.searchedBookCount = states.filter(({ state }) => state === 'ready').length;
  result.unsearchableBookCount = books.length - pending.length - result.searchedBookCount;

  const mentions: Mention[] = [];
  const rows = new Map<Mention, ChunkRow>();
  for await (const row of readVisibleParagraphs(term, cursor)) {
    const text = visibleText(row, cursor);
    for (const match of findMatches(row.text_content, term, { asName: true })) {
      const charOffset = row.char_offset + match.start;
      const mention: Mention = {
        // Text after the cursor is cut off, but never a part of the selected term itself.
        ...toFound(row, match, atLeast(text, row.text_content, match)),
        bookId: row.book_id,
        bookTitle: row.title,
        seriesId: row.series_id,
        seriesIndex: row.series_index,
        isHere:
          row.book_id === bookId &&
          row.chapter_index === cursor.chapterIndex &&
          charOffset === cursor.charOffset,
      };
      // The database only knows where a paragraph starts, and mistakes there must not matter.
      if (!isWithinSpoilerBoundary(mention, cursor)) continue;
      mentions.push(mention);
      rows.set(mention, row);
    }
    if (mentions.length > MAX_COUNTED_MENTIONS) {
      result.isCapped = true;
      break;
    }
  }

  result.totalEarlierCount = Math.min(
    mentions.filter(({ isHere }) => !isHere).length,
    MAX_COUNTED_MENTIONS,
  );
  const { earliest, firstFive } = rankFirstMentions(mentions, cursor);
  result.firstFive = firstFive;
  const row = earliest && rows.get(earliest);
  if (row) result.earliest = { ...earliest, excerpt: await readContext(row, earliest, cursor) };
  return result;
}

/** Volumes without a number are left out, because nobody can tell whether they come before. */
function findEarlierVolumes({ id, series_id, series_index }: BookRow): Promise<BookRow[]> {
  if (series_id === null || series_index === null) return Promise.resolve([]);
  return getAdapters().database.query<BookRow>(
    `${SELECT_BOOKS} WHERE series_id = ? AND series_index < ? AND id <> ? ORDER BY series_index`,
    [series_id, series_index, id],
  );
}

/**
 * The first line of defence against spoilers, with the same rule as in `spoiler-guard.ts`. A
 * comparison with NULL is never true, so books without a series or a number are left out.
 */
const visibleTo = (cursor: StoryPosition): Condition => ({
  sql: `(
    (books.id = ? AND (chapter_index < ? OR (chapter_index = ? AND char_offset <= ?)))
    OR (books.id <> ? AND books.series_id = ? AND books.series_index < ?)
  )`,
  params: [
    cursor.bookId,
    cursor.chapterIndex,
    cursor.chapterIndex,
    cursor.charOffset,
    cursor.bookId,
    cursor.seriesId,
    cursor.seriesIndex,
  ],
});

type VisibleRow = ChunkRow & Pick<BookRow, 'title' | 'series_id' | 'series_index'>;

/** Paragraphs with the term in the order of the story, as many as the caller needs. */
async function* readVisibleParagraphs(
  term: string,
  cursor: StoryPosition,
): AsyncGenerator<VisibleRow> {
  const { from, condition } = matchTerm(term, true);
  const boundary = visibleTo(cursor);
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const rows = await getAdapters().database.query<VisibleRow>(
      `SELECT book_chunks.*, books.title, books.series_id, books.series_index
       FROM ${from} JOIN books ON books.id = book_chunks.book_id
       WHERE ${condition.sql} AND ${boundary.sql}
       ORDER BY books.series_index, chapter_index, char_offset, book_chunks.id
       LIMIT ? OFFSET ?`,
      [...condition.params, ...boundary.params, PAGE_SIZE, offset],
    );
    yield* rows;
    if (rows.length < PAGE_SIZE) return;
  }
}

/** The part of a paragraph up to the end of the sentence that the reader is in. */
function visibleText(row: ChunkRow, cursor: StoryPosition): string {
  const isCurrentChapter =
    row.book_id === cursor.bookId && row.chapter_index === cursor.chapterIndex;
  return isCurrentChapter
    ? cutAfterSentence(row.text_content, cursor.charOffset - row.char_offset)
    : row.text_content;
}

const atLeast = (visible: string, complete: string, { start, length }: TextMatch) =>
  visible.length < start + length ? complete.slice(0, start + length) : visible;

async function readContext(
  { book_id, chapter_index, paragraph_index, char_offset, text_content }: ChunkRow,
  mention: Mention,
  cursor: StoryPosition,
): Promise<Excerpt> {
  const boundary = visibleTo(cursor);
  const rows = await getAdapters().database.query<ChunkRow>(
    `SELECT book_chunks.* FROM book_chunks JOIN books ON books.id = book_chunks.book_id
     WHERE book_id = ? AND chapter_index = ? AND paragraph_index BETWEEN ? AND ? AND ${boundary.sql}
     ORDER BY paragraph_index`,
    [
      book_id,
      chapter_index,
      paragraph_index - CONTEXT_PARAGRAPHS,
      paragraph_index + CONTEXT_PARAGRAPHS,
      ...boundary.params,
    ],
  );
  const match = { start: mention.charOffset - char_offset, length: mention.length };
  const paragraphs = rows.map((row) => {
    const text = visibleText(row, cursor);
    return row.paragraph_index === paragraph_index ? atLeast(text, text_content, match) : text;
  });
  const index = rows.findIndex((row) => row.paragraph_index === paragraph_index);
  return index < 0 ? mention.excerpt : extractContext(paragraphs, index, match);
}
