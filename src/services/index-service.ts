import { getAdapters } from '@/adapters';
import type { SQLValue } from '@/adapters/database/types';
import type { StorageKind } from '@/core/types';
import type { IndexedParagraph } from '@/workers/indexer-messages';
import { IndexerClient } from './indexer-client';

export type IndexingStatus =
  | { state: 'idle' }
  | {
      state: 'indexing';
      bookId: string;
      title: string;
      chaptersDone: number;
      /** 0 until the book has been opened. */
      totalChapters: number;
    };

interface WaitingBook {
  id: string;
  title: string;
  file_path: string;
  storage_kind: StorageKind;
}

interface Job {
  book: WaitingBook;
  isCancelled: boolean;
  client: IndexerClient | null;
  /** Resolves when nothing of it runs any more. Never rejects. */
  finished: Promise<void>;
}

/** Keeps the statements short, so that everything else has to wait for a moment at most. */
const MAX_BATCH_ROWS = 100;
const MAX_BATCH_LENGTH = 64_000;
/** Something else may have undone a part of the work, but not over and over again. */
const MAX_ATTEMPTS = 2;

const IDLE: IndexingStatus = { state: 'idle' };

/**
 * Fills the full-text index in the background, one book after another. The database knows which
 * books are missing, so nothing is forgotten when the app is closed.
 */
export class BookIndexer {
  private job: Job | null = null;
  private isRunning = false;
  /** Asked for again while looking for the next book, which may have come too early to see it. */
  private hasNews = false;
  /** Books that somebody is waiting for. */
  private urgent: string[] = [];
  /** Books that cannot be read. Trying again at once would never end. */
  private readonly failed = new Set<string>();
  /** Books that something else is working on. */
  private readonly blocked = new Set<string>();
  private current: IndexingStatus = IDLE;
  private readonly listeners = new Set<(status: IndexingStatus) => void>();

  get status(): IndexingStatus {
    return this.current;
  }

  hasFailed(bookId: string): boolean {
    return this.failed.has(bookId);
  }

  onChange(listener: (status: IndexingStatus) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /**
   * Indexes all books that need it, without waiting for them. `first` come before all others, and
   * get another chance if they have failed.
   */
  start({ first = [] }: { first?: readonly string[] } = {}): void {
    for (const id of first) this.failed.delete(id);
    this.urgent = [...first, ...this.urgent.filter((id) => !first.includes(id))];
    this.hasNews = true;
    if (!this.isRunning) void this.run();
  }

  /** Stops working on a book at once, and leaves it alone until `action` is done. */
  async pauseFor<T>(bookId: string, action: () => Promise<T>): Promise<T> {
    const { job } = this;
    const isAffected = job?.book.id === bookId;
    this.blocked.add(bookId);
    try {
      if (isAffected) {
        job.isCancelled = true;
        job.client?.close();
        await job.finished;
      }
      return await action();
    } finally {
      this.blocked.delete(bookId);
      // It may still be there, for example because deleting it has failed.
      if (isAffected || this.isRunning) this.start();
    }
  }

  private async run(): Promise<void> {
    this.isRunning = true;
    try {
      while (this.hasNews) {
        this.hasNews = false;
        for (let book = await this.findNext(); book; book = await this.findNext()) {
          await this.work(book);
        }
      }
    } catch (error) {
      console.error('Could not look for books to index', error);
    } finally {
      this.isRunning = false;
      this.report(IDLE);
    }
  }

  private async findNext(): Promise<WaitingBook | null> {
    const books = await getAdapters().database.query<WaitingBook>(
      `SELECT id, title, file_path, storage_kind FROM books
       WHERE fts_indexed = 0 AND format = 'epub'
       ORDER BY last_opened_at DESC, added_at DESC`,
    );
    const waiting = books.filter(({ id }) => !this.failed.has(id) && !this.blocked.has(id));
    const urgent = this.urgent
      .map((id) => waiting.find((book) => book.id === id))
      .find((book) => book !== undefined);
    return urgent ?? waiting[0] ?? null;
  }

  private async work(book: WaitingBook): Promise<void> {
    const job: Job = { book, isCancelled: false, client: null, finished: Promise.resolve() };
    this.job = job;
    job.finished = this.indexBook(job).catch((error: unknown) => {
      if (job.isCancelled) return;
      console.error(`Could not index "${book.title}"`, error);
      this.failed.add(book.id);
    });
    await job.finished;
    this.job = null;
  }

  private async indexBook(job: Job): Promise<void> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (await this.tryToIndex(job)) return;
    }
    throw new Error('Something keeps undoing the work');
  }

  /** False if a part of the work got lost. */
  private async tryToIndex(job: Job): Promise<boolean> {
    const { id, title, file_path, storage_kind } = job.book;
    const { fileSystem } = getAdapters();
    const report = (chaptersDone: number, totalChapters: number) =>
      this.report({ state: 'indexing', bookId: id, title, chaptersDone, totalChapters });
    report(0, 0);
    // Left behind if the app was closed in the middle of a book.
    if (await hasText(id)) await forgetText(id);

    const bytes = await fileSystem.readFileBytes(file_path, storage_kind);
    if (job.isCancelled) return true;
    const client = new IndexerClient();
    job.client = client;
    try {
      const { chapterCount } = await client.openBook(bytes);
      let total = 0;
      for (let chapterIndex = 0; chapterIndex < chapterCount; chapterIndex += 1) {
        report(chapterIndex, chapterCount);
        // The next chapter is only read once this one is stored, so memory stays small.
        const paragraphs = await client.readChapter(chapterIndex);
        for (const batch of splitIntoBatches(paragraphs)) {
          if (isCancelled(job)) return true;
          await storeBatch(id, chapterIndex, batch);
          // Lets taps and page turns go first.
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        total += paragraphs.length;
      }
      return isCancelled(job) || (await markIndexed(id, total));
    } finally {
      client.close();
    }
  }

  private report(status: IndexingStatus): void {
    if (this.current === status) return;
    this.current = status;
    for (const listener of this.listeners) listener(status);
  }
}

/** A function, because TypeScript assumes that a field stays the same across an `await`. */
const isCancelled = (job: Job) => job.isCancelled;

export const bookIndexer = new BookIndexer();

function* splitIntoBatches(paragraphs: readonly IndexedParagraph[]): Generator<IndexedParagraph[]> {
  let batch: IndexedParagraph[] = [];
  let length = 0;
  for (const paragraph of paragraphs) {
    const isFull =
      batch.length >= MAX_BATCH_ROWS || length + paragraph.text.length > MAX_BATCH_LENGTH;
    if (isFull && batch.length > 0) {
      yield batch;
      batch = [];
      length = 0;
    }
    batch.push(paragraph);
    length += paragraph.text.length;
  }
  if (batch.length > 0) yield batch;
}

/**
 * Two statements, but deliberately no transaction. All of the app shares one connection, so
 * whatever else is saved in the meantime would become a part of it. The reading position would be
 * lost if the app was closed right then. Each statement is complete on its own, and paragraphs
 * that never made it into the index are taken care of by `deleteText()`.
 */
async function storeBatch(
  bookId: string,
  chapterIndex: number,
  batch: readonly IndexedParagraph[],
): Promise<void> {
  const { database } = getAdapters();
  await database.execute(
    `INSERT INTO book_chunks (book_id, chapter_index, chapter_title, paragraph_index, char_offset,
       location_cfi, text_content)
     VALUES ${batch.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
    batch.flatMap((paragraph): SQLValue[] => [
      bookId,
      chapterIndex,
      paragraph.chapterTitle,
      paragraph.paragraphIndex,
      paragraph.charOffset,
      paragraph.locationCfi,
      paragraph.text,
    ]),
  );
  await database.execute(
    `INSERT INTO book_text_fts (rowid, text_content)
     SELECT id, text_content FROM book_chunks
     WHERE book_id = ? AND chapter_index = ? AND id NOT IN (SELECT id FROM book_text_fts_docsize)`,
    [bookId, chapterIndex],
  );
}

/**
 * Only if everything is there. A batch that was written during somebody else's transaction is gone
 * if that one failed. Resolves to whether the book can be searched now.
 */
async function markIndexed(bookId: string, paragraphCount: number): Promise<boolean> {
  const { database } = getAdapters();
  await database.execute(
    `UPDATE books SET fts_indexed = 1
     WHERE id = ? AND ? = (
       SELECT COUNT(*) FROM book_chunks
       WHERE book_id = ? AND id IN (SELECT id FROM book_text_fts_docsize)
     )`,
    [bookId, paragraphCount, bookId],
  );
  // On Android, the number of changed rows may belong to another statement that ran meanwhile.
  const rows = await database.query('SELECT 1 FROM books WHERE id = ? AND fts_indexed = 1', [
    bookId,
  ]);
  return rows.length > 0;
}

async function hasText(bookId: string): Promise<boolean> {
  const rows = await getAdapters().database.query(
    'SELECT 1 FROM book_chunks WHERE book_id = ? LIMIT 1',
    [bookId],
  );
  return rows.length > 0;
}

/**
 * Removes the text of a book from the search. Has to run in a transaction, and before the book
 * itself is deleted.
 *
 * The index does not store the text, so it has to be told what it should forget while the text is
 * still there. SQLite does not do that on its own, not even when it deletes the paragraphs together
 * with their book. After that, every search would fail with "missing row". Telling the index to
 * forget something that it never knew would damage it as well.
 */
export async function deleteText(bookId: string): Promise<void> {
  const { database } = getAdapters();
  await database.execute(
    `INSERT INTO book_text_fts (book_text_fts, rowid, text_content)
     SELECT 'delete', id, text_content FROM book_chunks
     WHERE book_id = ? AND id IN (SELECT id FROM book_text_fts_docsize)`,
    [bookId],
  );
  await database.execute('DELETE FROM book_chunks WHERE book_id = ?', [bookId]);
}

async function forgetText(bookId: string): Promise<void> {
  const { database } = getAdapters();
  await database.transaction(async () => {
    await deleteText(bookId);
    await database.execute('UPDATE books SET fts_indexed = 0 WHERE id = ?', [bookId]);
  });
}

/** Reads the text of a book again, for example after the rules for it have changed. */
export async function reindexBook(bookId: string): Promise<void> {
  await bookIndexer.pauseFor(bookId, () => forgetText(bookId));
  bookIndexer.start({ first: [bookId] });
}
