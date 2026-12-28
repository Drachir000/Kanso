import type { EpochMs, ReadingSession, ReadStatus } from './types';

/** Whoever looks into a book for a moment has not read it. */
export const MIN_SESSION_MS = 5_000;

/**
 * A page counts for at most this long. After that, somebody has probably put the device away without
 * closing the book.
 */
export const IDLE_LIMIT_MS = 5 * 60_000;

/** Reading without a pause of five minutes for longer than this is a clock that was changed. */
const MAX_SESSION_MS = 24 * 60 * 60_000;

export interface RunningSession {
  startedAt: EpochMs;
  /** The last page turn, tap or whatever else shows that somebody is there. */
  activeAt: EpochMs;
}

/** When a session ends that is over at `now`. */
export const sessionEnd = ({ activeAt }: RunningSession, now: EpochMs): EpochMs =>
  Math.min(now, activeAt + IDLE_LIMIT_MS);

/** Null if it is too short to count. */
export function finishSession(
  session: RunningSession,
  now: EpochMs,
): Pick<ReadingSession, 'startedAt' | 'endedAt' | 'durationMs'> | null {
  const endedAt = sessionEnd(session, now);
  const durationMs = Math.min(endedAt - session.startedAt, MAX_SESSION_MS);
  if (durationMs < MIN_SESSION_MS) return null;
  return { startedAt: session.startedAt, endedAt, durationMs };
}

/** How long a stored session counts, no matter where it comes from. */
const countedMs = ({ startedAt, endedAt, durationMs }: ReadingSession): number => {
  const counted = Math.min(durationMs, endedAt - startedAt, MAX_SESSION_MS);
  return Number.isFinite(counted) ? Math.max(0, counted) : 0;
};

export const totalReadingMs = (sessions: readonly ReadingSession[]): number =>
  sessions.reduce((sum, session) => sum + countedMs(session), 0);

interface CountedBook {
  id: string;
  title: string;
  readStatus: ReadStatus;
  /** 0..100 */
  percent: number;
}

export interface BookStats extends CountedBook {
  readingMs: number;
}

export interface ReadingStats {
  totalMs: number;
  sessionCount: number;
  /** How many books there are of each kind. */
  counts: Readonly<Record<ReadStatus, number>>;
  /** Books that somebody has spent time with, the most time first. */
  books: readonly BookStats[];
}

export function summarizeReading(
  books: readonly CountedBook[],
  sessions: readonly ReadingSession[],
): ReadingStats {
  const byBook = new Map<string, number>();
  for (const session of sessions) {
    byBook.set(session.bookId, (byBook.get(session.bookId) ?? 0) + countedMs(session));
  }
  const counts: Record<ReadStatus, number> = { unread: 0, reading: 0, finished: 0 };
  for (const { readStatus } of books) counts[readStatus] += 1;
  return {
    totalMs: totalReadingMs(sessions),
    sessionCount: sessions.length,
    counts,
    books: books
      .map(({ id, title, readStatus, percent }) => ({
        id,
        title,
        readStatus,
        percent,
        readingMs: byBook.get(id) ?? 0,
      }))
      .filter(({ readingMs }) => readingMs > 0)
      .sort((a, b) => b.readingMs - a.readingMs || a.title.localeCompare(b.title)),
  };
}

/** Such as "1h 24m" or "18m". Never rounds up. */
export function formatDuration(ms: number): string {
  const minutes = Number.isFinite(ms) ? Math.floor(Math.max(0, ms) / 60_000) : 0;
  if (minutes === 0) return ms > 0 ? '< 1m' : '0m';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}
