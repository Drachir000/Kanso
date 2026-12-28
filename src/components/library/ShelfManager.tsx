import { ArrowLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { IconButton } from '@/components/common/IconButton';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { SMALL_BUTTON } from '@/components/common/styles';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';
import { BookCover } from './BookCover';
import { BookList } from './BookList';

const countBooks = (count: number) => (count === 1 ? '1 book' : `${count} books`);
const MAX_COVERS = 3;

/** All shelves that the reader has made. */
export function ShelfManager() {
  const { books, shelves } = useLibraryStore();
  const { openPage, openPanel } = useUiStore.getState();

  return (
    <>
      {shelves.length > 0 ? (
        <ul aria-label="All shelves" className="divide-y divide-line">
          {shelves.map(({ id, name }) => {
            const own = books?.filter(({ shelfIds }) => shelfIds.includes(id)) ?? [];
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => openPage({ page: 'shelves', shelfId: id })}
                  className="flex min-h-20 w-full cursor-pointer items-center gap-4 py-3 text-left"
                >
                  <span className="min-w-0 grow">
                    <span className="block truncate font-serif text-lg">{name}</span>
                    <span className="block text-sm text-muted">{countBooks(own.length)}</span>
                  </span>
                  <span aria-hidden className="flex shrink-0 gap-1.5">
                    {own.slice(0, MAX_COVERS).map((book) => (
                      <span key={book.id} className="block w-9">
                        <BookCover book={book} />
                      </span>
                    ))}
                  </span>
                  <ChevronRight aria-hidden size={18} className="shrink-0 text-muted" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-4 text-muted">
          No shelves yet. A shelf holds any books you like, and a book can be on several of them.
        </p>
      )}
      <button
        type="button"
        onClick={() => openPanel({ kind: 'new-shelf' })}
        className={`${SMALL_BUTTON} mt-4 self-start`}
      >
        <Plus aria-hidden size={16} strokeWidth={1.75} />
        New shelf
      </button>
    </>
  );
}

/** The books on one shelf. */
export function ShelfDetail({ shelfId }: { shelfId: string }) {
  const { books, shelves } = useLibraryStore();
  const { goBack, openPanel } = useUiStore.getState();
  const shelf = shelves.find(({ id }) => id === shelfId);
  const own = books?.filter(({ shelfIds }) => shelfIds.includes(shelfId)) ?? [];

  return (
    <SafeAreaFrame
      header={
        <>
          <IconButton icon={ArrowLeft} label="Back" onClick={goBack} />
          <h1 className="min-w-0 grow truncate font-serif text-2xl">{shelf?.name ?? 'Shelf'}</h1>
          {shelf && (
            <>
              <IconButton
                icon={Plus}
                label="Add books"
                onClick={() => openPanel({ kind: 'add-to-shelf', shelfId })}
              />
              <IconButton
                icon={Pencil}
                label="Rename shelf"
                onClick={() => openPanel({ kind: 'rename-shelf', shelfId })}
              />
              <IconButton
                icon={Trash2}
                label="Delete shelf"
                onClick={() => openPanel({ kind: 'delete-shelf', shelfId })}
              />
            </>
          )}
        </>
      }
    >
      {shelf && own.length > 0 && <BookList books={own} label={shelf.name} />}
      {shelf && books !== null && own.length === 0 && (
        <p className="py-8 text-muted">This shelf is empty.</p>
      )}
      {!shelf && books !== null && (
        <p className="py-8 text-muted">This shelf isn’t in your library any more.</p>
      )}
    </SafeAreaFrame>
  );
}
