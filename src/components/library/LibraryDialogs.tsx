import { useState } from 'react';
import { ConfirmDialog, Dialog, NameDialog } from '@/components/common/Dialog';
import { MAIN_BUTTON, PLAIN_BUTTON } from '@/components/common/styles';
import type { Shelf } from '@/core/types';
import type { SeriesSummary } from '@/services/series-service';
import { notify } from '@/store/attempt';
import { series as seriesActions, shelves as shelfActions } from '@/store/library-actions';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';
import { BookActionsDialog } from './BookActionsDialog';
import { BookPickerDialog } from './BookPickerDialog';
import { countVolumes } from './SeriesView';

/** Whatever is open in front of the library. */
export function LibraryDialogs() {
  const panel = useUiStore((state) => state.panel);
  const { books, series, shelves } = useLibraryStore();
  if (!panel || !books) return null;

  if (panel.kind === 'new-shelf') return <NewShelfDialog />;
  if (panel.kind === 'book-actions') {
    const book = books.find(({ id }) => id === panel.bookId);
    return book ? <BookActionsDialog key={book.id} book={book} /> : null;
  }
  if ('seriesId' in panel) {
    const found = series.find(({ id }) => id === panel.seriesId);
    return found ? <SeriesDialog kind={panel.kind} series={found} /> : null;
  }
  if ('shelfId' in panel) {
    const found = shelves.find(({ id }) => id === panel.shelfId);
    return found ? <ShelfDialog kind={panel.kind} shelf={found} /> : null;
  }
  return null;
}

/** The page behind the dialog is about something that does not exist any more. */
function leave(message: string): void {
  useUiStore.getState().goBack();
  notify(message);
}

function SeriesDialog(props: {
  kind: 'rename-series' | 'merge-series' | 'delete-series' | 'add-to-series';
  series: SeriesSummary;
}) {
  const { kind, series } = props;
  const { books, series: allSeries } = useLibraryStore();
  const { id, name } = series;
  switch (kind) {
    case 'rename-series':
      return (
        <NameDialog
          title="Rename series"
          label="Name"
          name={name}
          action="Rename"
          onSave={(newName) => seriesActions.rename(id, newName)}
        />
      );
    case 'merge-series':
      return <MergeDialog series={series} />;
    case 'delete-series':
      return (
        <ConfirmDialog
          title={`Delete “${name}”?`}
          action="Delete"
          onConfirm={() =>
            void seriesActions.remove(id).then((isDeleted) => {
              if (isDeleted) leave(`Deleted “${name}”.`);
            })
          }
        >
          It has no volumes any more. Its glossary is deleted, too.
        </ConfirmDialog>
      );
    case 'add-to-series':
      return (
        <BookPickerDialog
          title={`Add books to “${name}”`}
          books={books?.filter(({ seriesId }) => seriesId !== id) ?? []}
          describe={(book) => {
            const current = allSeries.find((one) => one.id === book.seriesId);
            return current ? `Now in “${current.name}”` : null;
          }}
          onAdd={(bookIds) => seriesActions.addBooks(id, bookIds)}
        />
      );
  }
}

function MergeDialog({ series }: { series: SeriesSummary }) {
  const closePanel = useUiStore((state) => state.closePanel);
  const allSeries = useLibraryStore((state) => state.series);
  const others = allSeries.filter(({ id }) => id !== series.id);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const merge = async () => {
    const target = others.find(({ id }) => id === targetId);
    if (!target) return;
    setIsSaving(true);
    const isMerged = await seriesActions.merge(series.id, target.id);
    setIsSaving(false);
    if (isMerged) leave(`Merged “${series.name}” into “${target.name}”.`);
  };
  return (
    <Dialog title={`Merge “${series.name}”`}>
      <p className="-mt-3 text-muted">
        All volumes and the glossary move to the series that you choose. “{series.name}” goes away.
      </p>
      <div
        role="radiogroup"
        aria-label="Merge into"
        className="relative -mx-2 max-h-[40dvh] overflow-y-auto overscroll-contain px-2"
      >
        {others.map(({ id, name, volumes }) => (
          <label key={id} className="flex min-h-14 cursor-pointer items-center gap-3 py-1.5">
            <input
              type="radio"
              name="merge-target"
              checked={targetId === id}
              onChange={() => setTargetId(id)}
              className="size-5 shrink-0 accent-accent"
            />
            <span className="min-w-0 grow">
              <span className="block truncate">{name}</span>
              <span className="block text-sm text-muted">{countVolumes(volumes.length)}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={closePanel} className={PLAIN_BUTTON}>
          Cancel
        </button>
        <button
          type="button"
          disabled={targetId === null || isSaving}
          onClick={() => void merge()}
          className={MAIN_BUTTON}
        >
          Merge
        </button>
      </div>
    </Dialog>
  );
}

function NewShelfDialog() {
  return (
    <NameDialog
      title="New shelf"
      label="Name"
      action="Create"
      onSave={async (name) => (await shelfActions.create(name)) !== null}
    />
  );
}

function ShelfDialog(props: {
  kind: 'rename-shelf' | 'delete-shelf' | 'add-to-shelf';
  shelf: Shelf;
}) {
  const { kind, shelf } = props;
  const books = useLibraryStore((state) => state.books);
  const { id, name } = shelf;
  switch (kind) {
    case 'rename-shelf':
      return (
        <NameDialog
          title="Rename shelf"
          label="Name"
          name={name}
          action="Rename"
          onSave={(newName) => shelfActions.rename(id, newName)}
        />
      );
    case 'delete-shelf':
      return (
        <ConfirmDialog
          title={`Delete “${name}”?`}
          action="Delete"
          onConfirm={() =>
            void shelfActions.remove(id).then((isDeleted) => {
              if (isDeleted) leave(`Deleted “${name}”.`);
            })
          }
        >
          The books on it stay in your library.
        </ConfirmDialog>
      );
    case 'add-to-shelf':
      return (
        <BookPickerDialog
          title={`Add books to “${name}”`}
          books={books?.filter(({ shelfIds }) => !shelfIds.includes(id)) ?? []}
          onAdd={(bookIds) => shelfActions.addBooks(id, bookIds)}
        />
      );
  }
}
