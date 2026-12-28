import type { DatabaseAdapter } from '../../src/adapters/database/types';
import type { BookIndexer } from '../../src/services/index-service';
import { createSyntheticEpub, JURA_VOLUMES } from '../fixtures/synthetic-epub';
import type { TestAdapters } from './test-adapters';

/** Adds a book with its file, as an import does, but without indexing it. */
export async function addEpub(
  { database, fileSystem }: TestAdapters,
  id: string,
  bytes: Uint8Array,
  { title = `Title ${id}`, seriesId = null, seriesIndex = null, format = 'epub' }: AddOptions = {},
): Promise<void> {
  const path = `books/${id}.${format}`;
  fileSystem.files.set(path, bytes);
  await database.execute(
    `INSERT INTO books (id, file_hash, file_path, storage_kind, format, title, sort_title, added_at,
       series_id, series_index)
     VALUES (?, ?, ?, 'opfs', ?, ?, ?, 1, ?, ?)`,
    [id, `hash-${id}`, path, format, title, title, seriesId, seriesIndex],
  );
}

interface AddOptions {
  title?: string;
  seriesId?: string | null;
  seriesIndex?: number | null;
  format?: string;
}

export async function addSeries(db: DatabaseAdapter, id: string, name = id): Promise<void> {
  await db.execute(
    `INSERT INTO series (id, name, sort_name, created_at, updated_at) VALUES (?, ?, ?, 1, 1)`,
    [id, name, name],
  );
}

/** The three volumes of `JURA_VOLUMES` as `vol1` to `vol3` in the series `jura`. */
export async function addJuraSeries(adapters: TestAdapters): Promise<void> {
  await addSeries(adapters.database, 'jura', 'Chronicles of Jura');
  for (const [index, options] of JURA_VOLUMES.entries()) {
    await addEpub(adapters, `vol${index + 1}`, createSyntheticEpub(options).bytes, {
      title: options.title,
      seriesId: 'jura',
      seriesIndex: index + 1,
    });
  }
}

/** Resolves once the indexer has nothing left to do. */
export function whenIdle(indexer: BookIndexer): Promise<void> {
  return new Promise((resolve) => {
    if (indexer.status.state === 'idle') {
      // It may have been started a moment ago.
      setTimeout(() => {
        if (indexer.status.state === 'idle') resolve();
        else void whenIdle(indexer).then(resolve);
      }, 5);
      return;
    }
    const stop = indexer.onChange(({ state }) => {
      if (state !== 'idle') return;
      stop();
      resolve();
    });
  });
}

/** Throws if the full-text index does not fit the stored text exactly. */
export async function checkIndex(db: DatabaseAdapter): Promise<void> {
  await db.execute("INSERT INTO book_text_fts (book_text_fts, rank) VALUES ('integrity-check', 1)");
}
