import { SMALL_BUTTON } from '@/components/common/styles';
import { DEFAULT_LIBRARY_FILTERS, filterAndSortBooks } from '@/core/library-filter';
import type { LibraryBook } from '@/services/library-service';
import { useLibraryStore } from '@/store/library-store';
import { BookGrid } from './BookGrid';
import { LibraryFilters } from './LibraryFilters';

/** Books that can be searched, filtered and sorted. */
export function BookList({ books, label }: { books: readonly LibraryBook[]; label: string }) {
  const { filters, query, view, setFilters, setQuery } = useLibraryStore();
  const shown = filterAndSortBooks(books, { ...filters, query });

  const clear = () => {
    setQuery('');
    void setFilters({ ...DEFAULT_LIBRARY_FILTERS, sort: filters.sort });
  };
  return (
    <>
      <LibraryFilters books={books} />
      {shown.length > 0 ? (
        <BookGrid books={shown} view={view} label={label} />
      ) : (
        <div className="flex flex-col items-center gap-4 py-12 text-center text-muted">
          <p>No books match.</p>
          <button type="button" onClick={clear} className={`${SMALL_BUTTON} text-ink`}>
            Clear filters
          </button>
        </div>
      )}
    </>
  );
}
