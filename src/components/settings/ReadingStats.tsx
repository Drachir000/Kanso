import { useEffect, useState } from 'react';
import { SMALL_BUTTON } from '@/components/common/styles';
import { formatPercent } from '@/core/reading-progress';
import { formatDuration, type BookStats } from '@/core/reading-stats';
import { useStatsStore } from '@/store/stats-store';

const FIRST_BOOKS = 5;

/** How long somebody has been reading. All of it stays on this device. */
export function ReadingStats() {
  const stats = useStatsStore((state) => state.stats);
  const load = useStatsStore((state) => state.load);
  const [showsAll, setShowsAll] = useState(false);
  useEffect(() => void load(), [load]);

  const books = stats?.books ?? [];
  const shown = showsAll ? books : books.slice(0, FIRST_BOOKS);
  return (
    <section aria-labelledby="reading-stats" className="mt-10 max-w-xl">
      <h2 id="reading-stats" className="font-medium">
        Reading Stats
      </h2>
      {stats && (
        <dl className="mt-3 grid grid-cols-3 gap-2">
          <Figure label="Time read" value={formatDuration(stats.totalMs)} />
          <Figure label="Finished" value={String(stats.counts.finished)} />
          <Figure label="In progress" value={String(stats.counts.reading)} />
        </dl>
      )}
      {stats && books.length === 0 && (
        <p className="mt-3 text-sm text-muted">
          The time you spend with a book shows up here once you close it.
        </p>
      )}
      {books.length > 0 && (
        <ul aria-label="Time per book" className="mt-4 divide-y divide-line border-y border-line">
          {shown.map((book) => (
            <BookTime key={book.id} book={book} />
          ))}
        </ul>
      )}
      {books.length > shown.length && (
        <button type="button" onClick={() => setShowsAll(true)} className={`${SMALL_BUTTON} mt-3`}>
          Show all {books.length} books
        </button>
      )}
    </section>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col-reverse rounded-xl bg-surface px-3 py-2.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-serif text-xl">{value}</dd>
    </div>
  );
}

function BookTime({ book }: { book: BookStats }) {
  const isFinished = book.readStatus === 'finished';
  return (
    <li className="flex min-h-12 items-center gap-4 py-2 text-sm">
      <span className="min-w-0 grow truncate">{book.title}</span>
      <span className="shrink-0 text-muted tabular-nums">
        {isFinished ? 'Finished' : formatPercent(book.percent)}
      </span>
      <span className="w-16 shrink-0 text-right tabular-nums">
        {formatDuration(book.readingMs)}
      </span>
    </li>
  );
}
