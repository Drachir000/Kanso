import { Search, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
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
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="relative mx-6 mt-2">
      <Search aria-hidden size={18} className="absolute top-3.5 left-3 text-muted" />
      <input
        ref={(element) => {
          input.current = element;
          // The dialog looks for this attribute when it opens, which React does not set.
          if (term === '') element?.setAttribute('autofocus', '');
        }}
        type="text"
        role="searchbox"
        aria-label={label}
        placeholder={placeholder}
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        value={term}
        onChange={(event) => setTerm(event.target.value)}
        onKeyDown={(event) => {
          // Puts the keyboard of a phone away. The search runs without it.
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) input.current?.blur();
        }}
        className="h-11 w-full rounded-lg border border-line bg-surface px-10 text-base placeholder:text-muted"
      />
      {term !== '' && (
        <button
          type="button"
          aria-label="Clear"
          title="Clear"
          onClick={() => {
            setTerm('');
            input.current?.focus();
          }}
          className="absolute top-0 right-0 grid size-11 cursor-pointer place-items-center text-muted"
        >
          <X aria-hidden size={18} />
        </button>
      )}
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
