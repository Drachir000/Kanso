import { Sparkles } from 'lucide-react';
import { SMALL_BUTTON } from '@/components/common/styles';
import { formatPercent } from '@/core/reading-progress';
import type { SeriesSummary } from '@/services/series-service';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';
import { BookCover } from './BookCover';
import { GRID } from './BookGrid';

export const countVolumes = (count: number): string =>
  count === 1 ? '1 volume' : `${count} volumes`;

/** All series, each as a stack of its first volumes. */
export function SeriesView() {
  const { books, series, activity, findSeries } = useLibraryStore();
  const hasOthers = books?.some(({ seriesId }) => seriesId === null) ?? false;

  return (
    <>
      {series.length > 0 ? (
        <ul aria-label="All series" className={GRID}>
          {series.map((one) => (
            <SeriesCard key={one.id} series={one} />
          ))}
        </ul>
      ) : (
        <p className="py-4 text-muted">
          No series yet. Volumes that belong together are put into a series when you add them. You
          can also do that yourself, in the actions of a book.
        </p>
      )}
      {hasOthers && (
        <div className="mt-4 flex flex-col items-start gap-2 border-t border-line pt-5 text-sm text-muted">
          <p>Some of your books belong to no series. Kanso can look through them again.</p>
          <button
            type="button"
            disabled={activity !== null}
            onClick={() => void findSeries()}
            className={`${SMALL_BUTTON} text-ink`}
          >
            <Sparkles aria-hidden size={16} strokeWidth={1.75} />
            Find series
          </button>
        </div>
      )}
    </>
  );
}

function SeriesCard({ series }: { series: SeriesSummary }) {
  const openPage = useUiStore((state) => state.openPage);
  const { id, name, volumes, percent } = series;
  return (
    <li className="relative select-none">
      <Stack series={series} />
      <button
        type="button"
        onClick={() => openPage({ page: 'series', seriesId: id })}
        // The pseudo-element makes the whole card clickable, including the covers.
        className="mt-2 block w-full cursor-pointer text-left after:absolute after:inset-0"
      >
        <span className="line-clamp-2 font-serif leading-snug break-words">{name}</span>
        <span className="block text-sm text-muted tabular-nums">
          {countVolumes(volumes.length)}
          {percent > 0 && ` · ${formatPercent(percent)}`}
        </span>
      </button>
    </li>
  );
}

const MAX_COVERS = 3;

function Stack({ series }: { series: SeriesSummary }) {
  const covers = series.volumes.slice(0, MAX_COVERS);
  return (
    <span aria-hidden className="relative block aspect-2/3">
      {covers.map((book, index) => (
        <span
          key={book.id}
          className="absolute block w-[88%]"
          style={{ left: `${index * 6}%`, bottom: `${index * 4}%`, zIndex: MAX_COVERS - index }}
        >
          <BookCover book={book} />
        </span>
      ))}
      {covers.length === 0 && (
        <span className="absolute inset-0 rounded-md border border-dashed border-line" />
      )}
    </span>
  );
}
