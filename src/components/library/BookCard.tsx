import { EllipsisVertical } from 'lucide-react';
import { describeComic } from '@/core/book-format';
import { formatPercent } from '@/core/reading-progress';
import type { LibraryView } from '@/core/types';
import type { LibraryBook } from '@/services/library-service';
import { useUiStore } from '@/store/ui-store';
import { BookCover } from './BookCover';

/** One book. Opens on tap; the menu button, a right click or a long press show its actions. */
export function BookCard(props: {
  book: LibraryBook;
  view: LibraryView;
  /** Which volume it is, in the list of a series. */
  number?: number | null;
}) {
  const { book, view, number = null } = props;
  const openPage = useUiStore((state) => state.openPage);
  const openPanel = useUiStore((state) => state.openPanel);
  const showActions = () => openPanel({ kind: 'book-actions', bookId: book.id });
  const isGrid = view === 'grid';
  const comic = describeComic(book);

  return (
    <li
      onContextMenu={(event) => {
        event.preventDefault();
        showActions();
      }}
      className={`relative select-none ${isGrid ? '' : 'flex items-center gap-4 py-2'}`}
    >
      {number !== null && (
        <span className="w-8 shrink-0 text-center text-muted tabular-nums">{number}</span>
      )}
      <div className={isGrid ? '' : 'w-11 shrink-0'}>
        <BookCover book={book} />
      </div>
      <div className={isGrid ? 'mt-2 flex items-start' : 'flex min-w-0 grow items-center'}>
        <button
          type="button"
          onClick={() => openPage({ page: 'reader', bookId: book.id })}
          // The pseudo-element makes the whole card clickable, including the cover.
          className={`min-w-0 grow cursor-pointer text-left after:absolute after:inset-0 ${isGrid ? '' : 'flex items-center gap-4'}`}
        >
          <span className={isGrid ? 'block' : 'block min-w-0 grow'}>
            <span
              className={`font-serif leading-snug break-words ${isGrid ? 'line-clamp-2' : 'block truncate text-lg'}`}
            >
              {book.title}
            </span>
            <span className="block truncate text-sm text-muted">{book.author}</span>
            {comic && (
              <span className="block truncate text-xs text-muted tabular-nums">{comic}</span>
            )}
          </span>
          <ReadingState book={book} />
        </button>
        <button
          type="button"
          aria-label={`Actions for ${book.title}`}
          onClick={showActions}
          className={`relative z-1 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted hover:text-ink ${isGrid ? '-mt-2 -mr-3' : '-mr-3'}`}
        >
          <EllipsisVertical aria-hidden size={18} strokeWidth={1.75} />
        </button>
      </div>
    </li>
  );
}

function ReadingState({ book }: { book: LibraryBook }) {
  if (book.readStatus === 'unread') return null;
  return (
    <span className="block shrink-0 text-sm text-muted tabular-nums">
      {book.readStatus === 'finished' ? 'Finished' : formatPercent(book.percent)}
    </span>
  );
}
