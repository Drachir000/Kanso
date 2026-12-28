import { useEffect } from 'react';
import { SearchField } from '@/components/common/SearchField';
import type { Excerpt } from '@/services/search-service';
import { useReaderStore } from '@/store/reader-store';
import { useSearchStore, type SearchKind } from '@/store/search-store';

/** Keeps the results of a panel up to date while it is open. */
export function useSearching(kind: SearchKind): void {
  const enter = useSearchStore((state) => state.enter);
  useEffect(() => enter(kind, useReaderStore.getState().position), [enter, kind]);
}

/** What to look for. All panels share it, so a term does not have to be typed again. */
export function TermField({ label, placeholder }: { label: string; placeholder: string }) {
  const term = useSearchStore((state) => state.term);
  const setTerm = useSearchStore((state) => state.setTerm);
  return (
    <div className="mx-6 mt-2">
      <SearchField label={label} placeholder={placeholder} value={term} onChange={setTerm} />
    </div>
  );
}

/** A piece of text from a book with the match in bold. */
export function ExcerptText({ excerpt }: { excerpt: Excerpt }) {
  return (
    <>
      {excerpt.before}
      <mark className="bg-transparent font-bold text-accent">{excerpt.match}</mark>
      {excerpt.after}
    </>
  );
}

/** Tells that some text is still missing, and how far reading it is. */
export function PendingNote({ children }: { children: string }) {
  const indexing = useSearchStore((state) => state.indexing);
  const isBusy = indexing.state === 'indexing' && indexing.totalChapters > 0;
  return (
    <div className="mx-6 mt-3 rounded-lg bg-surface px-4 py-3 text-sm text-muted">
      <p>{children}</p>
      {isBusy && (
        <>
          <progress
            aria-label="Preparing for search"
            max={indexing.totalChapters}
            value={indexing.chaptersDone}
            className="mt-2 block h-1 w-full accent-accent"
          />
          <p className="mt-1 truncate text-xs">
            {indexing.title} · {indexing.chaptersDone} of {indexing.totalChapters} chapters
          </p>
        </>
      )}
    </div>
  );
}

/** Says why there is nothing to see. */
export function Hint({ children }: { children: string }) {
  return <p className="px-6 pt-4 text-muted">{children}</p>;
}
