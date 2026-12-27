import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { BookCover } from '@/components/library/BookCover';
import { describeComic } from '@/core/book-format';
import { formatFileSize } from '@/core/image-file';
import type { LibraryBook } from '@/services/library-service';
import { useUiStore } from '@/store/ui-store';

/** What the library knows about a comic, in place of its pages. */
export function ComicDetails({ book }: { book: LibraryBook }) {
  const goBack = useUiStore((state) => state.goBack);

  return (
    <SafeAreaFrame>
      <div className="m-auto flex w-full max-w-sm flex-col items-center py-6 text-center">
        <div className="w-44">
          <BookCover book={book} />
        </div>
        <h1 className="mt-6 font-serif text-2xl text-balance break-words">{book.title}</h1>
        {book.author && <p className="mt-1 text-muted">{book.author}</p>}
        <p className="mt-1 text-sm text-muted tabular-nums">
          {describeComic(book)} · {formatFileSize(book.fileSize)}
        </p>
        <p className="mt-6 text-balance">
          This comic is safe in your library, but Kanso can’t show its pages yet.
        </p>
        <button
          type="button"
          onClick={goBack}
          className="mt-6 min-h-12 cursor-pointer rounded-lg bg-ink px-5 font-medium text-bg"
        >
          Back to library
        </button>
      </div>
    </SafeAreaFrame>
  );
}
