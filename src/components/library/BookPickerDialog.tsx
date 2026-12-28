import { useState } from 'react';
import { Dialog } from '@/components/common/Dialog';
import { FIELD, MAIN_BUTTON, PLAIN_BUTTON } from '@/components/common/styles';
import { filterAndSortBooks } from '@/core/library-filter';
import type { LibraryBook } from '@/services/library-service';
import { useUiStore } from '@/store/ui-store';
import { BookCover } from './BookCover';

/** Lets the reader choose any number of books. */
export function BookPickerDialog(props: {
  title: string;
  books: readonly LibraryBook[];
  /** What else to know about a book, such as the series it would leave. */
  describe?: (book: LibraryBook) => string | null;
  onAdd: (bookIds: readonly string[]) => Promise<boolean>;
}) {
  const closePanel = useUiStore((state) => state.closePanel);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [isSaving, setIsSaving] = useState(false);
  const shown = filterAndSortBooks(props.books, { sort: 'title', query });

  const toggle = (id: string) => {
    const changed = new Set(chosen);
    if (!changed.delete(id)) changed.add(id);
    setChosen(changed);
  };
  const add = async () => {
    setIsSaving(true);
    const isAdded = await props.onAdd([...chosen]);
    setIsSaving(false);
    if (isAdded) closePanel();
  };
  return (
    <Dialog title={props.title} isCalm>
      {props.books.length === 0 ? (
        <p className="text-muted">All of your books are here already.</p>
      ) : (
        <>
          <input
            type="search"
            aria-label="Filter by title or author"
            placeholder="Title or author"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={`${FIELD} h-11 shrink-0`}
          />
          {/* `relative` keeps the visually hidden inputs beside their labels when this scrolls. */}
          <ul
            aria-label="Books"
            className="relative -mx-2 h-[45dvh] overflow-y-auto overscroll-contain px-2"
          >
            {shown.map((book) => {
              const hint = props.describe?.(book) ?? book.author;
              return (
                <li key={book.id}>
                  <label className="flex min-h-14 cursor-pointer items-center gap-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={chosen.has(book.id)}
                      onChange={() => toggle(book.id)}
                      className="size-5 shrink-0 accent-accent"
                    />
                    <span className="block w-8 shrink-0">
                      <BookCover book={book} />
                    </span>
                    <span className="min-w-0 grow">
                      <span className="block truncate">{book.title}</span>
                      <span className="block truncate text-sm text-muted">{hint}</span>
                    </span>
                  </label>
                </li>
              );
            })}
            {shown.length === 0 && <li className="py-6 text-muted">No books match.</li>}
          </ul>
        </>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={closePanel} className={PLAIN_BUTTON}>
          Cancel
        </button>
        <button
          type="button"
          disabled={chosen.size === 0 || isSaving}
          onClick={() => void add()}
          className={MAIN_BUTTON}
        >
          {chosen.size > 1 ? `Add ${chosen.size} books` : 'Add'}
        </button>
      </div>
    </Dialog>
  );
}
