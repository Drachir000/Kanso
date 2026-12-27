import { useEffect, useState } from 'react';
import { loadCoverObjectUrl, type LibraryBook } from '@/services/library-service';

/** Purely decorative, since title and author always stand next to it. */
export function BookCover({ book }: { book: LibraryBook }) {
  const [url, discard] = useCoverUrl(book);

  return (
    <span
      aria-hidden
      className="block aspect-2/3 w-full overflow-hidden rounded-md border border-line bg-surface shadow-sm"
    >
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          onError={discard}
          className="size-full object-cover"
        />
      ) : (
        <TypographicCover title={book.title} author={book.author} />
      )}
    </span>
  );
}

/** Stands in for missing covers. Sizes follow the cover's own width, from list to grid. */
function TypographicCover({ title, author }: { title: string; author: string }) {
  return (
    <span className="@container block size-full">
      <span className="flex size-full flex-col justify-between border-l-[6cqw] border-accent p-[9cqw]">
        <span className="line-clamp-5 font-serif text-[11cqw] leading-tight break-words">
          {title}
        </span>
        <span className="line-clamp-2 text-[8cqw] leading-tight text-muted">{author}</span>
      </span>
    </span>
  );
}

function useCoverUrl(book: LibraryBook): [url: string | null, discard: () => void] {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let current: string | null = null;
    let unmounted = false;
    loadCoverObjectUrl(book).then(
      (loaded) => {
        if (!loaded) return;
        if (unmounted) {
          URL.revokeObjectURL(loaded);
          return;
        }
        current = loaded;
        setUrl(loaded);
      },
      (error: unknown) => console.info(`No cover for "${book.title}"`, error),
    );
    return () => {
      unmounted = true;
      if (current) URL.revokeObjectURL(current);
    };
    // Covers never change, while `book` is a new object after every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  return [url, () => setUrl(null)];
}
