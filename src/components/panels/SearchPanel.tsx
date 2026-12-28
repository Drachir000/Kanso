import type { JumpTarget } from '@/core/navigation-history';
import type { SearchHit } from '@/services/search-service';
import { useSearchStore } from '@/store/search-store';
import { ExcerptText, Hint, PendingNote, TermField, useSearching } from './search-parts';

/** Finds text anywhere in the open book. */
export function SearchPanel(props: { onJump: (bookId: string, target: JumpTarget) => void }) {
  const { book, hits: result, isSearching, hasFailed } = useSearchStore();
  useSearching('search');
  if (!book) return null;
  if (book.format !== 'epub') return <Hint>Only EPUB books can be searched.</Hint>;

  return (
    <>
      <TermField label="Search in this book" placeholder="Search in this book" />
      {result?.state === 'pending' && (
        <PendingNote>
          This book is still being prepared for search. More results may follow.
        </PendingNote>
      )}
      {result?.state === 'failed' && (
        <Hint>The text of this book couldn’t be read, so it can’t be searched.</Hint>
      )}
      {hasFailed && <Hint>Couldn’t search. Try again.</Hint>}
      {!result && !hasFailed && (
        <Hint>{isSearching ? 'Searching…' : 'Type a word, a name or a phrase.'}</Hint>
      )}
      <p aria-live="polite" className="px-6 pt-4 text-sm text-muted empty:hidden">
        {result && result.state !== 'failed' && describeCount(result)}
      </p>
      {groupByChapter(result?.hits ?? []).map(({ title, hits }, index) => (
        <section key={index}>
          {title && (
            <h3 className="px-6 pt-4 pb-1 text-sm font-medium break-words text-muted">{title}</h3>
          )}
          <ul>
            {hits.map((hit) => (
              <li key={`${hit.chapterIndex}-${hit.charOffset}`}>
                <button
                  type="button"
                  onClick={() => props.onJump(book.id, hit)}
                  className="block w-full cursor-pointer px-6 py-2.5 text-left font-serif break-words -outline-offset-2 hover:bg-surface"
                >
                  <ExcerptText excerpt={hit.excerpt} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function describeCount(result: { term: string; hits: SearchHit[]; isCapped: boolean }): string {
  const count = result.hits.length;
  if (count === 0) return `No results for “${result.term}”.`;
  if (result.isCapped) return `The first ${count} results`;
  return count === 1 ? '1 result' : `${count} results`;
}

/** Chapters may span several files, and a file may hold several chapters. */
function groupByChapter(hits: readonly SearchHit[]): { title: string; hits: SearchHit[] }[] {
  const groups: { title: string; hits: SearchHit[] }[] = [];
  for (const hit of hits) {
    const last = groups.at(-1);
    if (last?.title === hit.chapterTitle) last.hits.push(hit);
    else groups.push({ title: hit.chapterTitle, hits: [hit] });
  }
  return groups;
}
