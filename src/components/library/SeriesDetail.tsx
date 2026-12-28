import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Merge,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { MAIN_BUTTON, PLAIN_BUTTON, SMALL_BUTTON } from '@/components/common/styles';
import { GlossaryPanel } from '@/components/panels/GlossaryPanel';
import { formatPercent } from '@/core/reading-progress';
import type { LibraryBook } from '@/services/library-service';
import type { SeriesSummary } from '@/services/series-service';
import { series as actions } from '@/store/library-actions';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';
import { BookCard } from './BookCard';
import { BookCover } from './BookCover';
import { countVolumes } from './SeriesView';

/** One series: its volumes in reading order, its glossary, and everything to correct it. */
export function SeriesDetail({ seriesId }: { seriesId: string }) {
  const { books, series } = useLibraryStore();
  const goBack = useUiStore((state) => state.goBack);
  const shown = series.find(({ id }) => id === seriesId);

  return (
    <SafeAreaFrame
      header={
        <>
          <IconButton icon={ArrowLeft} label="Back" onClick={goBack} />
          <h1 className="min-w-0 grow truncate font-serif text-2xl">{shown?.name ?? 'Series'}</h1>
        </>
      }
    >
      {shown && <Content series={shown} />}
      {!shown && books !== null && (
        <p className="py-8 text-muted">
          This series isn’t in your library any more. It goes away with its last volume.
        </p>
      )}
    </SafeAreaFrame>
  );
}

function Content({ series }: { series: SeriesSummary }) {
  const { openPanel, openBookAt } = useUiStore.getState();
  const hasOthers = useLibraryStore((state) => state.series.length > 1);
  const [isReordering, setIsReordering] = useState(false);
  const { id, volumes } = series;

  return (
    <>
      <p className="text-sm text-muted tabular-nums">
        {countVolumes(volumes.length)}
        {volumes.length > 0 && ` · ${formatPercent(series.percent)} read`}
      </p>
      {isReordering ? (
        <Reorder series={series} onDone={() => setIsReordering(false)} />
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            <Action
              icon={Plus}
              label="Add books"
              onClick={() => openPanel({ kind: 'add-to-series', seriesId: id })}
            />
            {volumes.length > 1 && (
              <Action icon={ArrowUpDown} label="Reorder" onClick={() => setIsReordering(true)} />
            )}
            <Action
              icon={Pencil}
              label="Rename"
              onClick={() => openPanel({ kind: 'rename-series', seriesId: id })}
            />
            {hasOthers && (
              <Action
                icon={Merge}
                label="Merge"
                onClick={() => openPanel({ kind: 'merge-series', seriesId: id })}
              />
            )}
            {volumes.length === 0 && (
              <Action
                icon={Trash2}
                label="Delete"
                onClick={() => openPanel({ kind: 'delete-series', seriesId: id })}
              />
            )}
          </div>
          <ol aria-label="Volumes" className="mt-4 divide-y divide-line">
            {volumes.map((book) => (
              <BookCard key={book.id} book={book} view="list" number={book.seriesIndex} />
            ))}
          </ol>
        </>
      )}
      <section aria-labelledby="glossary-heading" className="mt-8">
        <h2 id="glossary-heading" className="mb-2 font-medium">
          Series glossary
        </h2>
        {/* The entries bring their own distance to the edge. */}
        <div className="-mx-6">
          <GlossaryPanel seriesId={id} onJump={openBookAt} />
        </div>
      </section>
    </>
  );
}

function Action(props: { icon: typeof Plus; label: string; onClick: () => void }) {
  const Icon = props.icon;
  return (
    <button type="button" onClick={props.onClick} className={SMALL_BUTTON}>
      <Icon aria-hidden size={16} strokeWidth={1.75} />
      {props.label}
    </button>
  );
}

/** Buttons instead of dragging, because they work the same with a finger, a mouse and a keyboard. */
function Reorder({ series, onDone }: { series: SeriesSummary; onDone: () => void }) {
  const [order, setOrder] = useState<readonly LibraryBook[]>(series.volumes);
  const [isSaving, setIsSaving] = useState(false);

  const move = (from: number, to: number) => {
    const changed = [...order];
    changed.splice(to, 0, ...changed.splice(from, 1));
    setOrder(changed);
  };
  const save = async () => {
    setIsSaving(true);
    const isSaved = await actions.reorder(
      series.id,
      order.map(({ id }) => id),
    );
    setIsSaving(false);
    if (isSaved) onDone();
  };
  return (
    <>
      <ol aria-label="Volumes" className="mt-4 divide-y divide-line">
        {order.map((book, index) => (
          <li key={book.id} className="flex items-center gap-3 py-2">
            <span className="block w-9 shrink-0">
              <BookCover book={book} />
            </span>
            <span className="min-w-0 grow truncate font-serif">{book.title}</span>
            <span className="-mr-3 flex shrink-0">
              <IconButton
                icon={ArrowUp}
                label={`Move ${book.title} up`}
                disabled={index === 0}
                onClick={() => move(index, index - 1)}
              />
              <IconButton
                icon={ArrowDown}
                label={`Move ${book.title} down`}
                disabled={index === order.length - 1}
                onClick={() => move(index, index + 1)}
              />
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onDone} className={PLAIN_BUTTON}>
          Cancel
        </button>
        <button
          type="button"
          disabled={isSaving}
          onClick={() => void save()}
          className={MAIN_BUTTON}
        >
          Save order
        </button>
      </div>
    </>
  );
}
