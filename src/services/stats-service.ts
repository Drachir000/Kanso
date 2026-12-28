import { getAdapters } from '@/adapters';
import {
  finishSession,
  IDLE_LIMIT_MS,
  summarizeReading,
  totalReadingMs,
  type ReadingStats,
  type RunningSession,
} from '@/core/reading-stats';
import type { ReadingSession } from '@/core/types';
import { listBooks } from './book-query';

interface SessionRow {
  id: string;
  book_id: string;
  started_at: number;
  ended_at: number;
  duration_ms: number;
}

const toSession = (row: SessionRow): ReadingSession => ({
  id: row.id,
  bookId: row.book_id,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  durationMs: row.duration_ms,
});

/** The oldest one first. */
export async function listSessions(bookId?: string): Promise<ReadingSession[]> {
  const [condition, params] = bookId === undefined ? ['', []] : [' WHERE book_id = ?', [bookId]];
  const rows = await getAdapters().database.query<SessionRow>(
    `SELECT * FROM reading_sessions${condition} ORDER BY started_at`,
    params,
  );
  return rows.map(toSession);
}

export async function getBookReadingTimeMs(bookId: string): Promise<number> {
  return totalReadingMs(await listSessions(bookId));
}

export async function getReadingStatsSummary(): Promise<ReadingStats> {
  const [books, sessions] = await Promise.all([listBooks(), listSessions()]);
  return summarizeReading(books, sessions);
}

/**
 * Measures how long somebody reads one open book. Every session ends up as a row of its own: when
 * the book is closed, when the app leaves the screen, and when nothing has happened for a while.
 */
export class ReadingSessionTracker {
  private hasStarted = false;
  private isAway = false;
  private running: RunningSession | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Resolves once everything is stored. Never rejects. */
  private saving: Promise<void> = Promise.resolve();
  private readonly listening: Promise<(() => void)[]>;

  constructor(
    private readonly bookId: string,
    private readonly onError: (error: unknown) => void = (error) =>
      console.error('Could not save the reading time', error),
  ) {
    const { nativeHooks } = getAdapters();
    this.listening = Promise.all([
      nativeHooks.onAppHidden(() => {
        this.isAway = true;
        this.finish();
      }),
      nativeHooks.onAppShown(() => {
        this.isAway = false;
        this.noteActivity();
      }),
    ]);
  }

  /** The book is on the screen, and it is this one that is being read. */
  start(): void {
    this.hasStarted = true;
    this.noteActivity();
  }

  /** The reader has turned a page, or done anything else. */
  noteActivity(): void {
    if (!this.hasStarted || this.isAway) return;
    const now = Date.now();
    // Timers stand still while a computer sleeps.
    if (this.running && now - this.running.activeAt >= IDLE_LIMIT_MS) this.finish();
    if (this.running) {
      this.running.activeAt = now;
      return;
    }
    this.running = { startedAt: now, activeAt: now };
    this.waitForPause(IDLE_LIMIT_MS);
  }

  /** Stores what is left and stops watching the app. */
  async close(): Promise<void> {
    this.finish();
    this.hasStarted = false;
    for (const stop of await this.listening) stop();
    await this.saving;
  }

  private waitForPause(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.running) return;
      const rest = this.running.activeAt + IDLE_LIMIT_MS - Date.now();
      if (rest > 0) this.waitForPause(rest);
      else this.finish();
    }, delay);
  }

  private finish(): void {
    clearTimeout(this.timer);
    const session = this.running && finishSession(this.running, Date.now());
    this.running = null;
    if (!session) return;
    // Sent at once and as a single statement, since the page may be about to close.
    const saved = getAdapters()
      .database.execute(
        `INSERT INTO reading_sessions (id, book_id, started_at, ended_at, duration_ms)
         VALUES (?, ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          this.bookId,
          session.startedAt,
          session.endedAt,
          Math.round(session.durationMs),
        ],
      )
      .then(() => undefined, this.onError);
    this.saving = Promise.all([this.saving, saved]).then(() => undefined);
  }
}
