import { describe, expect, it } from 'vitest';
import {
  finishSession,
  formatDuration,
  IDLE_LIMIT_MS,
  MIN_SESSION_MS,
  sessionEnd,
  summarizeReading,
  totalReadingMs,
} from '@/core/reading-stats';
import type { ReadingSession } from '@/core/types';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const session = (bookId: string, durationMs: number, startedAt = 1000): ReadingSession => ({
  id: `${bookId}-${startedAt}`,
  bookId,
  startedAt,
  endedAt: startedAt + durationMs,
  durationMs,
});

describe('a session', () => {
  it('lasts until the book is closed', () => {
    const running = { startedAt: 1000, activeAt: 61_000 };
    expect(finishSession(running, 91_000)).toEqual({
      startedAt: 1000,
      endedAt: 91_000,
      durationMs: 90_000,
    });
  });

  it('does not count if it was only a look', () => {
    const running = { startedAt: 1000, activeAt: 1000 };
    expect(finishSession(running, 1000 + MIN_SESSION_MS - 1)).toBeNull();
    expect(finishSession(running, 1000 + MIN_SESSION_MS)?.durationMs).toBe(MIN_SESSION_MS);
  });

  it('ends five minutes after the last sign of somebody', () => {
    const running = { startedAt: 0, activeAt: 10 * MINUTE };
    expect(sessionEnd(running, 12 * MINUTE)).toBe(12 * MINUTE);
    // The computer was asleep, so nothing could stop the time earlier.
    expect(finishSession(running, 9 * HOUR)?.durationMs).toBe(10 * MINUTE + IDLE_LIMIT_MS);
  });

  it('does not count if somebody has set the clock back', () => {
    expect(finishSession({ startedAt: 5 * HOUR, activeAt: 5 * HOUR }, HOUR)).toBeNull();
  });
});

describe('the summary', () => {
  const book = (id: string, readStatus: 'unread' | 'reading' | 'finished', percent: number) => ({
    id,
    title: `Book ${id}`,
    readStatus,
    percent,
  });

  it('adds up the time of every book', () => {
    const summary = summarizeReading(
      [book('a', 'reading', 40), book('b', 'finished', 100), book('c', 'unread', 0)],
      [session('a', 10 * MINUTE), session('b', HOUR), session('a', 5 * MINUTE, 2 * HOUR)],
    );
    expect(summary).toEqual({
      totalMs: HOUR + 15 * MINUTE,
      sessionCount: 3,
      counts: { unread: 1, reading: 1, finished: 1 },
      books: [
        { ...book('b', 'finished', 100), readingMs: HOUR },
        { ...book('a', 'reading', 40), readingMs: 15 * MINUTE },
      ],
    });
  });

  it('is empty without books', () => {
    expect(summarizeReading([], [])).toEqual({
      totalMs: 0,
      sessionCount: 0,
      counts: { unread: 0, reading: 0, finished: 0 },
      books: [],
    });
  });

  it('does not believe impossible sessions', () => {
    const impossible = [
      { ...session('a', MINUTE), durationMs: 900 * HOUR },
      { ...session('a', MINUTE), endedAt: 0 },
      session('a', 400 * 24 * HOUR),
    ];
    expect(totalReadingMs(impossible)).toBe(MINUTE + 24 * HOUR);
  });
});

describe('a duration', () => {
  it.each([
    [0, '0m'],
    [-5, '0m'],
    [NaN, '0m'],
    [20_000, '< 1m'],
    [MINUTE, '1m'],
    [18 * MINUTE + 59_000, '18m'],
    [HOUR, '1h'],
    [HOUR + 24 * MINUTE, '1h 24m'],
    [130 * HOUR + MINUTE, '130h 1m'],
  ])('%d ms is %s', (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});
