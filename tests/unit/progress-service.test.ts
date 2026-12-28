import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import {
  getProgress,
  markOpened,
  ProgressSaver,
  saveProgress,
  type ProgressUpdate,
} from '@/services/progress-service';
import { insertBook } from '../helpers/fixtures';
import { NodeFileDatabase } from '../helpers/node-file-database';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

let folder: string;
let db: NodeFileDatabase;
let adapters: TestAdapters;

/** Opens the database file like a fresh app start. */
async function startApp(): Promise<void> {
  db = new NodeFileDatabase(join(folder, 'kanso.db'));
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'kanso-progress-'));
  await startApp();
  await insertBook(db, 'b');
});

afterEach(async () => {
  vi.useRealTimers();
  await db.close();
  rmSync(folder, { recursive: true });
});

const at = (percent: number, chapterIndex = 2): ProgressUpdate => ({
  locationCfi: `epubcfi(/6/${chapterIndex * 2 + 2}!/4/2/1:${percent})`,
  chapterIndex,
  charOffset: percent * 10,
  scrollFraction: 0.25,
  percent,
});

async function readBookRow() {
  const [row] = await db.query<{ read_status: string; last_opened_at: number | null }>(
    "SELECT read_status, last_opened_at FROM books WHERE id = 'b'",
  );
  return row;
}

describe('saveProgress', () => {
  it('stores the position, overwrites it, and survives an app restart', async () => {
    expect(await getProgress('b')).toBeNull();
    await saveProgress('b', at(10));
    await saveProgress('b', at(42.5, 3));

    await db.close();
    await startApp();
    expect(await getProgress('b')).toEqual({
      bookId: 'b',
      locationCfi: 'epubcfi(/6/8!/4/2/1:42.5)',
      chapterIndex: 3,
      charOffset: 425,
      pageIndex: 0,
      scrollFraction: 0.25,
      percent: 42.5,
      updatedAt: expect.any(Number) as number,
    });
  });

  it('stores the page of a comic, and where on it the reader was', async () => {
    await saveProgress('b', { pageIndex: 6, scrollFraction: 0.375, percent: 58.3 });

    await db.close();
    await startApp();
    expect(await getProgress('b')).toMatchObject({
      locationCfi: null,
      chapterIndex: 0,
      pageIndex: 6,
      scrollFraction: 0.375,
      percent: 58.3,
    });
    expect((await readBookRow())?.read_status).toBe('reading');

    await saveProgress('b', { pageIndex: 11, scrollFraction: 0, percent: 100 });
    expect(await getProgress('b')).toMatchObject({ pageIndex: 11, scrollFraction: 0 });
    expect((await readBookRow())?.read_status).toBe('finished');
  });

  it('moves the book from unread to reading to finished, and back when paging back', async () => {
    const seen = [(await readBookRow())?.read_status];
    for (const percent of [1, 98.9, 99, 40]) {
      await saveProgress('b', at(percent));
      seen.push((await readBookRow())?.read_status);
    }
    expect(seen).toEqual(['unread', 'reading', 'reading', 'finished', 'reading']);
  });

  it('sends the position first and without a transaction', async () => {
    const execute = vi.spyOn(db, 'execute');
    const transaction = vi.spyOn(db, 'transaction');
    const saving = saveProgress('b', at(10));
    // Both statements are on their way before anything is awaited.
    expect(execute.mock.calls.map(([sql]) => sql.trim().split(/\s+/, 3).join(' '))).toEqual([
      'INSERT INTO progress',
      'UPDATE books SET',
    ]);
    await saving;
    expect(transaction).not.toHaveBeenCalled();
  });

  it('opening a book lists it as recent but claims no progress', async () => {
    await markOpened('b');
    expect(await readBookRow()).toEqual({
      read_status: 'unread',
      last_opened_at: expect.any(Number) as number,
    });
    expect(await getProgress('b')).toBeNull();
  });
});

describe('ProgressSaver', () => {
  const onError = vi.fn();
  let saver: ProgressSaver;

  beforeEach(() => {
    onError.mockReset();
    vi.useFakeTimers();
    saver = new ProgressSaver('b', onError);
  });

  afterEach(() => saver.close());

  it('waits for a pause and then saves only the last position', async () => {
    const execute = vi.spyOn(db, 'execute');
    for (const percent of [10, 11, 12]) {
      saver.schedule(at(percent));
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(execute).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(100);
    await saver.flush();
    expect(execute).toHaveBeenCalledTimes(2);
    expect((await getProgress('b'))?.percent).toBe(12);
  });

  it('saves at once on flush, and only once', async () => {
    const execute = vi.spyOn(db, 'execute');
    saver.schedule(at(20));
    await saver.flush();
    expect((await getProgress('b'))?.percent).toBe(20);

    await vi.advanceTimersByTimeAsync(1000);
    await saver.flush();
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('saves at once when the app is hidden', async () => {
    saver.schedule(at(30));
    adapters.hideApp();
    await saver.flush();
    expect((await getProgress('b'))?.percent).toBe(30);
  });

  it('saves on close and stops listening', async () => {
    saver.schedule(at(40));
    await saver.close();
    expect((await getProgress('b'))?.percent).toBe(40);
    expect(adapters.hiddenListeners.size).toBe(0);
  });

  it('never lets an older position win', async () => {
    saver.schedule(at(50));
    const first = saver.flush();
    saver.schedule(at(51));
    await Promise.all([first, saver.flush()]);
    expect((await getProgress('b'))?.percent).toBe(51);
  });

  it('reports a failed save and tries again later', async () => {
    const execute = vi.spyOn(db, 'execute').mockRejectedValue(new Error('disk full'));
    saver.schedule(at(60));
    await saver.flush();
    expect(onError).toHaveBeenCalledTimes(1);

    execute.mockRestore();
    await saver.flush();
    expect((await getProgress('b'))?.percent).toBe(60);
  });
});
