import type { LibraryView } from '@/core/types';
import type { LibraryBook } from '@/services/library-service';
import { BookCard } from './BookCard';

export const GRID =
  'grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-5 gap-y-7 pt-2 pb-4';

export function BookGrid(props: {
  books: readonly LibraryBook[];
  view: LibraryView;
  label: string;
}) {
  return (
    <ul aria-label={props.label} className={props.view === 'grid' ? GRID : 'divide-y divide-line'}>
      {props.books.map((book) => (
        <BookCard key={book.id} book={book} view={props.view} />
      ))}
    </ul>
  );
}
