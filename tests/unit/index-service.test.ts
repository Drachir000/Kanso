import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { BookIndexer, type IndexingStatus } from '@/services/index-service';
import { saveProgress } from '@/services/progress-service';
import { createSyntheticEpub } from '../fixtures/synthetic-epub';
import { countRows } from '../helpers/fixtures';
import { InThreadIndexerWorker } from '../helpers/in-thread-indexer-worker';
import { NodeFileDatabase } from '../helpers/node-file-database';
import { addEpub, checkIndex, whenIdle } from '../helpers/search-library';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

let folder: string;
let db: NodeFileDatabase;
let adapters: TestAdapters;
let indexer: BookIndexer;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'kanso-index-'));
  db = new NodeFileDatabase(join(folder, 'kanso.db'));
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
  indexer = new BookIndexer();
  InThreadIndexerWorker.reset();
  vi.stubGlobal('Worker', InThreadIndexerWorker);
});

afterEach(async () => {
  await whenIdle(indexer);
  await db.close();
  rmSync(folder, { recursive: true });
});

const book = (chapters: number, paragraphsPerChapter = 3) =>
  createSyntheticEpub({ chapters, paragraphsPerChapter }).bytes;

async function readyBooks(): Promise<string[]> {
  const rows = await db.query<{ id: string }>(
    'SELECT id FROM books WHERE fts_indexed = 1 ORDER BY id',
  );
  return rows.map(({ id }) => id);
}

const watch = (): IndexingStatus[] => {
  const seen: IndexingStatus[] = [];
  indexer.onChange((status) => seen.push(status));
  return seen;
};

/** Resolves as soon as the indexer asks for this chapter. */
const chapterRead = (chapterIndex: number) =>
  new Promise<void>((resolve) => {
    InThreadIndexerWorker.beforeAnswer = (request) => {
      if (request.type === 'readChapter' && request.chapterIndex === chapterIndex) resolve();
    };
  });

describe('the queue', () => {
  it('reads every book once and tells how far it is', async () => {
    await addEpub(adapters, 'a', book(3), { title: 'The Lamp' });
    const seen = watch();
    indexer.start();
    await whenIdle(indexer);
    const about = { state: 'indexing', bookId: 'a', title: 'The Lamp' };
    expect(seen).toEqual([
      { ...about, chaptersDone: 0, totalChapters: 0 },
      { ...about, chaptersDone: 0, totalChapters: 3 },
      { ...about, chaptersDone: 1, totalChapters: 3 },
      { ...about, chaptersDone: 2, totalChapters: 3 },
      { state: 'idle' },
    ]);
    expect(await readyBooks()).toEqual(['a']);
    // Three paragraphs and a heading per chapter.
    expect(await countRows(db, 'book_chunks')).toBe(12);
    await checkIndex(db);

    indexer.start();
    await whenIdle(indexer);
    expect(InThreadIndexerWorker.instances).toHaveLength(1);
    expect(InThreadIndexerWorker.instances[0]?.isTerminated).toBe(true);
  });

  it('leaves out everything that is no EPUB', async () => {
    await addEpub(adapters, 'a', new Uint8Array(1), { format: 'cbz' });
    await addEpub(adapters, 'b', new Uint8Array(1), { format: 'mobi' });
    indexer.start();
    await whenIdle(indexer);
    expect(InThreadIndexerWorker.instances).toEqual([]);
  });

  it('notices books that are added while it is busy', async () => {
    await addEpub(adapters, 'a', book(3));
    const isBusy = chapterRead(1);
    indexer.start();
    await isBusy;
    await addEpub(adapters, 'b', book(1));
    indexer.start();
    await whenIdle(indexer);
    expect(await readyBooks()).toEqual(['a', 'b']);
  });

  it('starts with what somebody is waiting for', async () => {
    for (const id of ['a', 'b', 'c']) await addEpub(adapters, id, book(1));
    const seen = watch();
    indexer.start({ first: ['c'] });
    await whenIdle(indexer);
    expect(seen[0]).toMatchObject({ bookId: 'c' });
    expect(await readyBooks()).toEqual(['a', 'b', 'c']);
  });

  it('skips broken books until somebody asks for them', async () => {
    const onError = vi.spyOn(console, 'error').mockReturnValue();
    await addEpub(adapters, 'broken', new Uint8Array(50));
    await addEpub(adapters, 'fine', book(1));
    indexer.start();
    await whenIdle(indexer);
    expect(await readyBooks()).toEqual(['fine']);
    expect(indexer.hasFailed('broken')).toBe(true);
    indexer.start();
    await whenIdle(indexer);
    expect(onError).toHaveBeenCalledTimes(1);

    adapters.fileSystem.files.set('books/broken.epub', book(1));
    indexer.start({ first: ['broken'] });
    await whenIdle(indexer);
    expect(indexer.hasFailed('broken')).toBe(false);
    expect(await readyBooks()).toEqual(['broken', 'fine']);
  });

  it('stores long chapters in several steps', async () => {
    const execute = vi.spyOn(db, 'execute');
    const long = 'word '.repeat(9000).trim();
    await addEpub(
      adapters,
      'a',
      createSyntheticEpub({
        chapterTexts: [Array.from({ length: 249 }, () => 'Short.'), [long, long, long]],
      }).bytes,
    );
    execute.mockClear();
    indexer.start();
    await whenIdle(indexer);
    const rowsPerStep = execute.mock.calls
      .filter(([statement]) => statement.includes('INSERT INTO book_chunks'))
      .map(([, params]) => (params?.length ?? 0) / 7);
    expect(rowsPerStep).toEqual([100, 100, 50, 2, 1, 1]);
    expect(await readyBooks()).toEqual(['a']);
    await checkIndex(db);
  });
});

describe('when something gets in the way', () => {
  it('starts a book again if the app was closed in the middle', async () => {
    await addEpub(adapters, 'a', book(4));
    const isBusy = chapterRead(2);
    indexer.start();
    await isBusy;
    // Like a new start of the app, which knows nothing about the work before it.
    const paused = indexer.pauseFor('a', async () => {
      expect(await countRows(db, 'book_chunks')).toBeGreaterThan(0);
      expect(await readyBooks()).toEqual([]);
      const next = new BookIndexer();
      next.start();
      await whenIdle(next);
    });
    await paused;
    expect(await readyBooks()).toEqual(['a']);
    expect(await countRows(db, 'book_chunks')).toBe(16);
    await checkIndex(db);
  });

  it('starts a book again if a part of the work was undone', async () => {
    await addEpub(adapters, 'a', book(5));
    const isFirst = () => InThreadIndexerWorker.instances.length === 1;
    let undo: Promise<unknown> = Promise.resolve();
    let isUndone = () => {};
    InThreadIndexerWorker.beforeAnswer = async (request) => {
      if (request.type !== 'readChapter' || !isFirst()) return;
      if (request.chapterIndex === 1) {
        // Something else saves a lot, and fails in the end.
        const failing = new Promise<void>((resolve) => (isUndone = resolve));
        await new Promise<void>((hasBegun) => {
          undo = db
            .transaction(async () => {
              hasBegun();
              await failing;
              throw new Error('No space left');
            })
            .catch(() => undefined);
        });
      }
      if (request.chapterIndex === 3) {
        isUndone();
        await undo;
      }
    };
    indexer.start();
    await whenIdle(indexer);
    expect(InThreadIndexerWorker.instances).toHaveLength(2);
    expect(await readyBooks()).toEqual(['a']);
    expect(await countRows(db, 'book_chunks')).toBe(20);
    await checkIndex(db);
  });

  it('never holds back a reading position', async () => {
    await addEpub(adapters, 'a', book(4));
    const other = new DatabaseSync(join(folder, 'kanso.db'), { readOnly: true });
    const saved: unknown[] = [];
    InThreadIndexerWorker.beforeAnswer = async (request) => {
      if (request.type !== 'readChapter') return;
      const chapterIndex = request.chapterIndex;
      await saveProgress('a', {
        locationCfi: 'x',
        chapterIndex,
        charOffset: 5,
        scrollFraction: 0,
        percent: 1,
      });
      // Another connection only sees what would survive if the app was closed right now.
      saved.push(other.prepare('SELECT chapter_index FROM progress').get()?.chapter_index);
    };
    const transaction = vi.spyOn(db, 'transaction');
    indexer.start();
    await whenIdle(indexer);
    other.close();
    expect(saved).toEqual([0, 1, 2, 3]);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('stops at once for something more important, and leaves the book alone', async () => {
    await addEpub(adapters, 'a', book(9));
    await addEpub(adapters, 'b', book(1));
    const isBusy = chapterRead(1);
    indexer.start({ first: ['a'] });
    await isBusy;
    const chunks = 'SELECT COUNT(*) AS n FROM book_chunks WHERE book_id = ?';
    await indexer.pauseFor('a', async () => {
      expect(InThreadIndexerWorker.instances[0]?.isTerminated).toBe(true);
      const before = await db.query(chunks, ['a']);
      await whenIdle(indexer);
      // The next one can go on in the meantime.
      expect(await readyBooks()).toEqual(['b']);
      expect(await db.query(chunks, ['a'])).toEqual(before);
    });
    await whenIdle(indexer);
    expect(await readyBooks()).toEqual(['a', 'b']);
    await checkIndex(db);
  });

  it('tells nobody who has stopped listening', async () => {
    await addEpub(adapters, 'a', book(1));
    const listener = vi.fn();
    indexer.onChange(listener)();
    indexer.start();
    await whenIdle(indexer);
    expect(listener).not.toHaveBeenCalled();
  });
});
