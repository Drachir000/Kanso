import { useEffect, useState } from 'react';
import { loadCoverObjectUrl, type LibraryBook } from '@/services/library-service';

export function BookCover({ book }: { book: LibraryBook }) {
  const { id, title, author } = book;
  return <Cover key={id} title={title} author={author} load={() => loadCoverObjectUrl(book)} />;
}

/**
 * Purely decorative, since title and author always stand next to it. `load` is only called once and
 * resolves to an object URL, which belongs to this component then. Give it a `key` that changes
 * together with the cover.
 */
export function Cover(props: {
  title: string;
  author: string;
  load: (signal: AbortSignal) => Promise<string | null>;
}) {
  const { title, author } = props;
  const [url, discard] = useObjectUrl(props.load, title);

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
        <TypographicCover title={title} author={author} />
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

function useObjectUrl(
  load: (signal: AbortSignal) => Promise<string | null>,
  title: string,
): [url: string | null, discard: () => void] {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let current: string | null = null;
    const unmounting = new AbortController();
    load(unmounting.signal).then(
      (loaded) => {
        if (!loaded) return;
        if (unmounting.signal.aborted) {
          URL.revokeObjectURL(loaded);
          return;
        }
        current = loaded;
        setUrl(loaded);
      },
      (error: unknown) => {
        if (!unmounting.signal.aborted) console.info(`No cover for "${title}"`, error);
      },
    );
    return () => {
      unmounting.abort();
      if (current) URL.revokeObjectURL(current);
    };
    // Covers never change, while `load` is a new function each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return [url, () => setUrl(null)];
}
