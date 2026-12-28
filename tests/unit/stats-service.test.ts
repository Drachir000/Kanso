import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { deleteBook } from '@/services/library-service';
import { saveProgress } from '@/services/progress-service';
import {
  getBookReadingTimeMs,
  getReadingStatsSummary,
  listSessions,
  ReadingSessionTracker,
} from '@/services/stats-service';
import { countRows, insertBook } from '../helpers/fixtures';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const START = new Date('2026-12-28T20:00:00Z').getTime();

let db: MemoryDatabase;
let adapters: TestAdapters;

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
  await insertBook(db, 'a');
  await insertBook(db, 'b');
  vi.useFakeTimers({ now: START });
});

afterEach(async () => {
  vi.useRealTimers();
  await db.close();
});

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const durations = async (bookId?: string) =>
  (await listSessions(bookId)).map(({ durationMs }) => durationMs / SECOND);

function read(bookId = 'a'): ReadingSessionTracker {
  const tracker = new ReadingSessionTracker(bookId);
  tracker.start();
  return tracker;
}

/** Turns a page every minute. */
async function turnPages(tracker: ReadingSessionTracker, minutes: number): Promise<void> {
  for (let minute = 0; minute < minutes; minute += 1) {
    await wait(MINUTE);
    tracker.noteActivity();
  }
}

describe('measuring a session', () => {
  it('stores one row when the book is closed', async () => {
    const tracker = read();
    await turnPages(tracker, 12);
    await wait(30 * SECOND);
    expect(await countRows(db, 'reading_sessions')).toBe(0);
    await tracker.close();
    expect(await listSessions()).toEqual([
      {
        id: expect.any(String) as string,
        bookId: 'a',
        startedAt: START,
        endedAt: START + 12.5 * MINUTE,
        durationMs: 12.5 * MINUTE,
      },
    ]);
  });

  it('forgets books that were only opened for a moment', async () => {
    const short = read();
    await wait(4999);
    await short.close();
    expect(await durations()).toEqual([]);
    const long = read();
    await wait(5000);
    await long.close();
    expect(await durations()).toEqual([5]);
  });

  it('does not count what happens before the book is on the screen', async () => {
    const tracker = new ReadingSessionTracker('a');
    tracker.noteActivity();
    await wait(MINUTE);
    tracker.start();
    await wait(20 * SECOND);
    await tracker.close();
    expect(await durations()).toEqual([20]);
  });

  it('stops after five minutes without a sign of life, and starts again with the next one', async () => {
    const tracker = read();
    await turnPages(tracker, 2);
    await wait(60 * MINUTE);
    // Stored without waiting for anybody to come back.
    expect(await durations()).toEqual([7 * 60]);
    tracker.noteActivity();
    await wait(MINUTE);
    await tracker.close();
    expect(await durations()).toEqual([7 * 60, 60]);
  });

  it('is not fooled by timers that stood still while the computer was asleep', async () => {
    const tracker = read();
    await wait(MINUTE);
    vi.setSystemTime(START + 8 * 60 * MINUTE);
    tracker.noteActivity();
    await wait(MINUTE);
    await tracker.close();
    expect(await durations()).toEqual([5 * 60, 60]);
  });

  it('stores the time at once when the app leaves the screen, and goes on when it is back', async () => {
    const tracker = read();
    await wait(MINUTE);
    adapters.hideApp();
    await wait(0);
    expect(await durations()).toEqual([60]);
    // Nothing that still happens in the background counts.
    tracker.noteActivity();
    await wait(10 * MINUTE);
    adapters.showApp();
    await wait(2 * MINUTE);
    await tracker.close();
    expect(await durations()).toEqual([60, 120]);
  });

  it('listens to nothing any more once the book is closed', async () => {
    const tracker = read();
    await tracker.close();
    expect(adapters.hiddenListeners.size).toBe(0);
    tracker.noteActivity();
    adapters.showApp();
    await wait(MINUTE);
    adapters.hideApp();
    await wait(0);
    expect(await durations()).toEqual([]);
  });

  it('keeps two books apart', async () => {
    const first = read('a');
    await wait(MINUTE);
    const second = read('b');
    await first.close();
    await wait(2 * MINUTE);
    await second.close();
    expect(await durations('a')).toEqual([60]);
    expect(await durations('b')).toEqual([120]);
  });

  it('reports a failure instead of breaking the reader', async () => {
    const onError = vi.fn();
    const tracker = new ReadingSessionTracker('gone', onError);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    tracker.start();
    await wait(MINUTE);
    await expect(tracker.close()).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('the summary', () => {
  const addSession = (id: string, bookId: string, minutes: number) =>
    db.execute(
      `INSERT INTO reading_sessions (id, book_id, started_at, ended_at, duration_ms)
       VALUES (?, ?, ?, ?, ?)`,
      [id, bookId, START, START + minutes * MINUTE, minutes * MINUTE],
    );

  it('adds everything up, per book and in total', async () => {
    await insertBook(db, 'c');
    await addSession('1', 'a', 10);
    await addSession('2', 'a', 14);
    await addSession('3', 'b', 60);
    const place = { locationCfi: 'x', chapterIndex: 0, charOffset: 0, scrollFraction: 0 };
    await saveProgress('a', { ...place, percent: 40 });
    await saveProgress('b', { ...place, percent: 100 });

    expect(await getBookReadingTimeMs('a')).toBe(24 * MINUTE);
    expect(await getBookReadingTimeMs('c')).toBe(0);
    expect(await getReadingStatsSummary()).toMatchObject({
      totalMs: 84 * MINUTE,
      sessionCount: 3,
      counts: { unread: 1, reading: 1, finished: 1 },
      books: [
        { id: 'b', percent: 100, readingMs: 60 * MINUTE },
        { id: 'a', percent: 40, readingMs: 24 * MINUTE },
      ],
    });
  });

  it('forgets a book together with its sessions', async () => {
    await addSession('1', 'a', 10);
    await addSession('2', 'b', 5);
    vi.useRealTimers();
    await deleteBook('a');
    expect(await listSessions()).toMatchObject([{ id: '2' }]);
    expect(await getReadingStatsSummary()).toMatchObject({ totalMs: 5 * MINUTE, sessionCount: 1 });
  });
});
