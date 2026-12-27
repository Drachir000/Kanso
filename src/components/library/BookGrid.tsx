import type { LibraryView } from '@/core/types';
import type { LibraryBook } from '@/services/library-service';
import { BookCard } from './BookCard';

export function BookGrid({ books, view }: { books: readonly LibraryBook[]; view: LibraryView }) {
  return (
    <ul
      aria-label="All books"
      className={
        view === 'grid'
          ? 'grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-5 gap-y-7 pt-2'
          : 'divide-y divide-line'
      }
    >
      {books.map((book) => (
        <BookCard key={book.id} book={book} view={view} />
      ))}
    </ul>
  );
}
