import { BookCheck, ChevronRight, LibraryBig, Layers, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useState, type SubmitEvent } from 'react';
import { ConfirmDialog, Dialog } from '@/components/common/Dialog';
import {
  FIELD,
  MAIN_BUTTON,
  OUTLINED_BUTTON,
  PLAIN_BUTTON,
  SMALL_BUTTON,
} from '@/components/common/styles';
import { isOwnFile } from '@/core/device-path';
import { formatDuration } from '@/core/reading-stats';
import type { LibraryBook } from '@/services/library-service';
import { getBookReadingTimeMs } from '@/services/stats-service';
import { notify } from '@/store/attempt';
import { series as seriesActions, shelves as shelfActions } from '@/store/library-actions';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';

type View = 'actions' | 'series' | 'shelves' | 'remove';

/** Everything that can be done with one book, apart from reading it. */
export function BookActionsDialog({ book }: { book: LibraryBook }) {
  const [view, setView] = useState<View>('actions');
  const showActions = () => setView('actions');
  switch (view) {
    case 'actions':
      return <Actions book={book} onShow={setView} />;
    case 'series':
      return <SeriesForm book={book} onDone={showActions} />;
    case 'shelves':
      return <Shelves book={book} onDone={showActions} />;
    case 'remove':
      return <Removal book={book} />;
  }
}

function Actions({ book, onShow }: { book: LibraryBook; onShow: (view: View) => void }) {
  const closePanel = useUiStore((state) => state.closePanel);
  const { series, shelves, markBook } = useLibraryStore();
  const isFinished = book.readStatus === 'finished';
  const current = series.find(({ id }) => id === book.seriesId);
  const number = book.seriesIndex === null ? '' : `, volume ${book.seriesIndex}`;
  const own = shelves.filter(({ id }) => book.shelfIds.includes(id));

  return (
    <Dialog title={book.title}>
      <div className="-mt-4 text-muted">
        <p>{book.author}</p>
        <ReadingTime bookId={book.id} />
      </div>
      <div className="divide-y divide-line border-y border-line">
        <Row
          icon={Layers}
          label="Series"
          value={current ? `${current.name}${number}` : 'None'}
          onClick={() => onShow('series')}
        />
        <Row
          icon={LibraryBig}
          label="Shelves"
          value={own.length > 0 ? own.map(({ name }) => name).join(', ') : 'None'}
          onClick={() => onShow('shelves')}
        />
        <button
          type="button"
          onClick={() => {
            closePanel();
            void markBook(book, !isFinished);
          }}
          className={ROW}
        >
          <BookCheck aria-hidden size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
          {isFinished ? 'Mark as unread' : 'Mark as read'}
        </button>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={closePanel} className={PLAIN_BUTTON}>
          Close
        </button>
        <button
          type="button"
          onClick={() => onShow('remove')}
          className={`${OUTLINED_BUTTON} text-accent`}
        >
          Remove from library
        </button>
      </div>
    </Dialog>
  );
}

/** Says nothing about books that nobody has read yet. */
function ReadingTime({ bookId }: { bookId: string }) {
  const [time, setTime] = useState(0);
  useEffect(() => {
    let isGone = false;
    getBookReadingTimeMs(bookId).then(
      (ms) => {
        if (!isGone) setTime(ms);
      },
      (error: unknown) => console.error('Could not load the reading time', error),
    );
    return () => {
      isGone = true;
    };
  }, [bookId]);
  return time > 0 && <p className="mt-1 text-sm">Read for {formatDuration(time)}</p>;
}

const ROW = 'flex min-h-14 w-full cursor-pointer items-center gap-3 text-left -outline-offset-2';

function Row(props: { icon: LucideIcon; label: string; value: string; onClick: () => void }) {
  const Icon = props.icon;
  return (
    <button type="button" onClick={props.onClick} className={ROW}>
      <Icon aria-hidden size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
      <span className="shrink-0">{props.label}</span>
      <span className="min-w-0 grow truncate text-right text-sm text-muted">{props.value}</span>
      <ChevronRight aria-hidden size={16} className="shrink-0 text-muted" />
    </button>
  );
}

/** The name decides: one that does not exist yet becomes a new series. */
function SeriesForm({ book, onDone }: { book: LibraryBook; onDone: () => void }) {
  const id = useId();
  const series = useLibraryStore((state) => state.series);
  const current = series.find((one) => one.id === book.seriesId);
  const [name, setName] = useState(current?.name ?? '');
  const [number, setNumber] = useState(book.seriesIndex === null ? '' : String(book.seriesIndex));
  const [isSaving, setIsSaving] = useState(false);
  const isComplete = name.trim() !== '';

  const save = async () => {
    setIsSaving(true);
    const index = number === '' ? null : Number(number);
    // Another series can have the same name, for example the manga of a novel.
    const isSame = current !== undefined && current.name === name.trim();
    const isSaved = await (isSame
      ? seriesActions.setNumber(book.id, current.id, index)
      : seriesActions.assign(book.id, name, index));
    setIsSaving(false);
    if (isSaved) onDone();
  };
  const takeOut = async () => {
    if (!current || !(await seriesActions.removeBook(book.id))) return;
    onDone();
    notify(`Took “${book.title}” out of “${current.name}”.`, {
      label: 'Undo',
      run: () => void seriesActions.assign(book.id, current.name, book.seriesIndex),
    });
  };
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (isComplete && !isSaving) void save();
  };

  return (
    <Dialog title={`Series of “${book.title}”`} isCalm>
      <form onSubmit={onSubmit} className="flex flex-col gap-5">
        <div className="flex gap-3">
          <label htmlFor={`${id}-name`} className="min-w-0 grow text-sm text-muted">
            Series name
            <input
              id={`${id}-name`}
              type="text"
              list={`${id}-names`}
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={`${FIELD} mt-1 h-12`}
            />
          </label>
          <datalist id={`${id}-names`}>
            {series.map((one) => (
              <option key={one.id} value={one.name} />
            ))}
          </datalist>
          <label htmlFor={`${id}-number`} className="w-24 shrink-0 text-sm text-muted">
            Volume
            <input
              id={`${id}-number`}
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={number}
              onChange={(event) => setNumber(event.target.value)}
              className={`${FIELD} mt-1 h-12`}
            />
          </label>
        </div>
        {current && (
          <button
            type="button"
            onClick={() => void takeOut()}
            className={`${SMALL_BUTTON} self-start`}
          >
            Remove from series
          </button>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onDone} className={PLAIN_BUTTON}>
            Cancel
          </button>
          <button type="submit" disabled={!isComplete || isSaving} className={MAIN_BUTTON}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Every change is saved at once. */
function Shelves({ book, onDone }: { book: LibraryBook; onDone: () => void }) {
  const shelves = useLibraryStore((state) => state.shelves);
  const [name, setName] = useState('');
  // Shows what was tapped until it is saved, or a box would jump back for a moment.
  const [changing, setChanging] = useState<ReadonlyMap<string, boolean>>(new Map());

  const put = async (shelfId: string, isOn: boolean) => {
    setChanging((before) => new Map(before).set(shelfId, isOn));
    await (isOn
      ? shelfActions.addBooks(shelfId, [book.id])
      : shelfActions.removeBook(shelfId, book.id));
    setChanging((before) => new Map([...before].filter(([id]) => id !== shelfId)));
  };
  const create = async () => {
    const shelf = await shelfActions.create(name);
    if (!shelf) return;
    setName('');
    await shelfActions.addBooks(shelf.id, [book.id]);
  };
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() !== '') void create();
  };
  return (
    <Dialog title={`Shelves of “${book.title}”`} isCalm>
      {shelves.length > 0 && (
        <div role="group" aria-label="Shelves" className="flex flex-col">
          {shelves.map((shelf) => (
            <label key={shelf.id} className="flex min-h-12 cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={changing.get(shelf.id) ?? book.shelfIds.includes(shelf.id)}
                onChange={(event) => void put(shelf.id, event.target.checked)}
                className="size-5 shrink-0 accent-accent"
              />
              <span className="min-w-0 break-words">{shelf.name}</span>
            </label>
          ))}
        </div>
      )}
      <form onSubmit={onSubmit} className="flex gap-2">
        <input
          type="text"
          aria-label="Name of a new shelf"
          placeholder="New shelf"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={`${FIELD} h-12`}
        />
        <button type="submit" disabled={name.trim() === ''} className={OUTLINED_BUTTON}>
          Create
        </button>
      </form>
      <div className="flex justify-end">
        <button type="button" onClick={onDone} className={PLAIN_BUTTON}>
          Done
        </button>
      </div>
    </Dialog>
  );
}

function Removal({ book }: { book: LibraryBook }) {
  const closePanel = useUiStore((state) => state.closePanel);
  const removeBook = useLibraryStore((state) => state.removeBook);
  return (
    <ConfirmDialog
      title={`Remove “${book.title}”?`}
      action="Remove"
      onConfirm={() => {
        closePanel();
        void removeBook(book);
      }}
    >
      {isOwnFile(book.storageKind)
        ? 'This deletes Kanso’s copy of the book and your place in it. The file you imported it from is not touched.'
        : 'This deletes your place in the book and your notes. The file itself stays where it is on your device.'}
    </ConfirmDialog>
  );
}
