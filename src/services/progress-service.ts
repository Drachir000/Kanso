import { getAdapters } from '@/adapters';
import { clampFraction, clampPercent, readStatusFor } from '@/core/reading-progress';
import type { EpochMs, Progress, ReadStatus } from '@/core/types';

interface PositionInBook {
  /** Position within the chapter, or within the page of a comic, 0..1. */
  scrollFraction: number;
  /** Position within the book, 0..100. */
  percent: number;
}

export interface EbookProgress extends PositionInBook {
  locationCfi: string;
  chapterIndex: number;
  /** Characters from the start of the chapter to the start of the page. */
  charOffset: number;
}

export interface ComicProgress extends PositionInBook {
  /** Counted from 0. */
  pageIndex: number;
}

export type ProgressUpdate = EbookProgress | ComicProgress;

interface ProgressRow {
  book_id: string;
  location_cfi: string | null;
  chapter_index: number;
  char_offset: number;
  page_index: number;
  scroll_fraction: number;
  percent: number;
  updated_at: number;
}

const toProgress = (row: ProgressRow): Progress => ({
  bookId: row.book_id,
  locationCfi: row.location_cfi,
  chapterIndex: row.chapter_index,
  charOffset: row.char_offset,
  pageIndex: row.page_index,
  scrollFraction: row.scroll_fraction,
  percent: row.percent,
  updatedAt: row.updated_at,
});

export async function getProgress(bookId: string): Promise<Progress | null> {
  const [row] = await getAdapters().database.query<ProgressRow>(
    'SELECT * FROM progress WHERE book_id = ?',
    [bookId],
  );
  return row ? toProgress(row) : null;
}

/** Of all books that have been opened. */
export async function listProgress(): Promise<Progress[]> {
  const rows = await getAdapters().database.query<ProgressRow>('SELECT * FROM progress');
  return rows.map(toProgress);
}

/** Puts the book at the top of "Continue Reading" without claiming any progress. */
export async function markOpened(bookId: string): Promise<void> {
  await getAdapters().database.execute('UPDATE books SET last_opened_at = ? WHERE id = ?', [
    Date.now(),
    bookId,
  ]);
}

/**
 * Stores the position, then the status shown in the library.
 *
 * Deliberately not a transaction. This often runs while the page is being closed, when only
 * statements that were already sent still arrive. A BEGIN without its COMMIT would lose the
 * position, whereas the first statement alone is enough to resume. That is also why both are
 * sent at once instead of one after the other.
 */
export async function saveProgress(bookId: string, update: ProgressUpdate): Promise<void> {
  const { database } = getAdapters();
  const now = Date.now();
  const percent = clampPercent(update.percent);
  const { locationCfi, chapterIndex, charOffset, pageIndex } = {
    locationCfi: null,
    chapterIndex: 0,
    charOffset: 0,
    pageIndex: 0,
    ...update,
  };
  await Promise.all([
    database.execute(
      `INSERT INTO progress (book_id, location_cfi, chapter_index, char_offset, page_index,
         scroll_fraction, percent, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (book_id) DO UPDATE SET
         location_cfi = excluded.location_cfi,
         chapter_index = excluded.chapter_index,
         char_offset = excluded.char_offset,
         page_index = excluded.page_index,
         scroll_fraction = excluded.scroll_fraction,
         percent = excluded.percent,
         updated_at = excluded.updated_at`,
      [
        bookId,
        locationCfi,
        chapterIndex,
        charOffset,
        pageIndex,
        clampFraction(update.scrollFraction),
        percent,
        now,
      ],
    ),
    database.execute('UPDATE books SET last_opened_at = ?, read_status = ? WHERE id = ?', [
      now,
      readStatusFor(percent),
      bookId,
    ]),
  ]);
}

/** What the reader says about a book. The position stays, so the next page turn decides again. */
export async function setReadStatus(
  bookId: string,
  status: Extract<ReadStatus, 'finished' | 'unread'>,
): Promise<void> {
  await getAdapters().database.execute('UPDATE books SET read_status = ? WHERE id = ?', [
    status,
    bookId,
  ]);
}

/**
 * Stores a position from another device. Chapter and offset are not known until the book is opened.
 * As long as they are 0, a search for first mentions finds too little instead of too much.
 *
 * `replaces` is the time of the position that was compared with it. If the reader has turned a page
 * since then, that one stays. Resolves to whether the position was stored.
 */
export async function receiveProgress(
  bookId: string,
  position: { locationCfi: string | null; pageIndex: number; percent: number },
  { isFinished, replaces }: { isFinished: boolean; replaces: EpochMs | null },
): Promise<boolean> {
  const { database } = getAdapters();
  const percent = clampPercent(position.percent);
  const now = Date.now();
  await database.execute(
    `INSERT INTO progress (book_id, location_cfi, chapter_index, char_offset, page_index,
       scroll_fraction, percent, updated_at)
     VALUES (?, ?, 0, 0, ?, 0, ?, ?)
     ON CONFLICT (book_id) DO UPDATE SET
       location_cfi = excluded.location_cfi,
       chapter_index = 0,
       char_offset = 0,
       page_index = excluded.page_index,
       scroll_fraction = 0,
       percent = excluded.percent,
       updated_at = excluded.updated_at
     WHERE progress.updated_at = ?`,
    [bookId, position.locationCfi, position.pageIndex, percent, now, replaces],
  );
  const stored = await getProgress(bookId);
  if (stored?.updatedAt !== now || stored.percent !== percent) return false;
  await database.execute('UPDATE books SET read_status = ? WHERE id = ?', [
    isFinished ? 'finished' : readStatusFor(percent),
    bookId,
  ]);
  return true;
}

const SAVE_DELAY_MS = 400;

/** Saves the position of one open book shortly after the last page turn, or at once on demand. */
export class ProgressSaver {
  private pending: ProgressUpdate | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Saves run one after another, so an older position never overwrites a newer one. */
  private saving: Promise<void> = Promise.resolve();
  private stopListening: Promise<() => void>;
  private wasFinished = false;

  /** `onFinished` is called once the first position at the end of the book is saved. */
  constructor(
    private readonly bookId: string,
    private readonly onError: (error: unknown) => void,
    private readonly onFinished: () => void = () => undefined,
  ) {
    this.stopListening = getAdapters().nativeHooks.onAppHidden(() => void this.flush());
  }

  schedule(update: ProgressUpdate): void {
    this.pending = update;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY_MS);
  }

  /** Saves a waiting position now. Resolves when every save has finished, and never rejects. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const update = this.pending;
    this.pending = null;
    if (update) {
      this.saving = this.saving
        .then(async () => {
          await saveProgress(this.bookId, update);
          if (this.wasFinished || readStatusFor(update.percent) !== 'finished') return;
          this.wasFinished = true;
          this.onFinished();
        })
        .catch((error: unknown) => {
          // Try again with the next flush, unless the reader has moved on since.
          this.pending ??= update;
          this.onError(error);
        });
    }
    return this.saving;
  }

  /** Saves what is waiting and stops watching the app. */
  async close(): Promise<void> {
    const saved = this.flush();
    (await this.stopListening)();
    await saved;
  }
}
