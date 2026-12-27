import type { LibraryBook } from '@/services/library-service';
import { useUiStore } from '@/store/ui-store';
import { BookCover } from './BookCover';
import { ReadingProgressBar } from './ReadingProgressBar';

const MAX_BOOKS = 5;

/** The books that were opened last and are not finished yet. */
export function ContinueReading({ books }: { books: readonly LibraryBook[] }) {
  const openPage = useUiStore((state) => state.openPage);
  const recent = books
    .filter((book) => book.lastOpenedAt !== null && book.readStatus !== 'finished')
    .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
    .slice(0, MAX_BOOKS);
  if (recent.length === 0) return null;

  return (
    <section aria-labelledby="continue-heading" className="mb-8">
      <h2 id="continue-heading" className="mb-3 font-medium">
        Continue Reading
      </h2>
      <ul className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1">
        {recent.map((book) => (
          <li key={book.id} className="w-72 shrink-0 grow snap-start">
            <button
              type="button"
              onClick={() => openPage({ page: 'reader', bookId: book.id })}
              className="flex w-full cursor-pointer gap-4 rounded-xl border border-line bg-surface p-3 text-left select-none"
            >
              <span className="block w-20 shrink-0">
                <BookCover book={book} />
              </span>
              <span className="flex min-w-0 grow flex-col justify-between py-1">
                <span className="block">
                  <span className="line-clamp-2 font-serif text-lg leading-snug break-words">
                    {book.title}
                  </span>
                  <span className="mt-0.5 block truncate text-sm text-muted">{book.author}</span>
                </span>
                <ReadingProgressBar percent={book.percent} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
