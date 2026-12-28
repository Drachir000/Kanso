import { useEffect, useRef, useState } from 'react';
import { BrightnessGesture } from '@/components/reader/BrightnessGesture';
import { ComicReader } from '@/components/reader/ComicReader';
import { EbookReader } from '@/components/reader/EbookReader';
import { OpeningMessage, ReaderProblem } from '@/components/reader/ReaderMessages';
import { useSteadyHeight } from '@/components/reader/use-reader-page';
import { isComicFormat } from '@/core/book-format';
import { getBookById, type LibraryBook } from '@/services/library-service';

type Lookup =
  | { status: 'searching' | 'missing' }
  | { status: 'found'; book: LibraryBook }
  | { status: 'failed'; problem: string };

/** Comics and ebooks share nothing but the address, so each kind has a reader of its own. */
export function ReaderPage({ bookId }: { bookId: string }) {
  const lookup = useBook(bookId);
  const page = useRef<HTMLDivElement>(null);
  useSteadyHeight(page);
  return (
    <div ref={page} className="fixed inset-0 overflow-hidden bg-bg text-ink">
      {lookup.status === 'searching' && <OpeningMessage />}
      {lookup.status === 'missing' && <ReaderProblem kind="unknown-book" detail={null} />}
      {lookup.status === 'failed' && <ReaderProblem kind="unreadable" detail={lookup.problem} />}
      {lookup.status === 'found' &&
        (isComicFormat(lookup.book.format) ? (
          <ComicReader book={lookup.book} />
        ) : (
          <EbookReader bookId={bookId} />
        ))}
      <BrightnessGesture />
    </div>
  );
}

function useBook(bookId: string): Lookup {
  const [result, setResult] = useState<{ bookId: string; lookup: Lookup } | null>(null);

  useEffect(() => {
    let isCurrent = true;
    const show = (lookup: Lookup) => {
      if (isCurrent) setResult({ bookId, lookup });
    };
    getBookById(bookId).then(
      (book) => show(book ? { status: 'found', book } : { status: 'missing' }),
      (error: unknown) => {
        console.error('Could not look up the book', error);
        show({ status: 'failed', problem: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [bookId]);

  // The address may already name another book.
  return result?.bookId === bookId ? result.lookup : { status: 'searching' };
}
