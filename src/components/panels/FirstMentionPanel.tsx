import { BookOpen, Pin, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { storyPlaceLabel, type JumpTarget } from '@/core/navigation-history';
import type { Mention } from '@/services/search-service';
import { useSearchStore } from '@/store/search-store';
import { PinForm } from './PinForm';
import { ExcerptText, Hint, PendingNote, TermField, useSearching } from './search-parts';

type Jump = (bookId: string, target: JumpTarget) => void;

/** Where a name came up first, without giving away anything that the reader has not read yet. */
export function FirstMentionPanel({ onJump }: { onJump: Jump }) {
  const { book, askedFrom, mentions: result, isSearching, hasFailed } = useSearchStore();
  useSearching('first-mention');
  if (!book) return null;
  if (book.format !== 'epub') return <Hint>Only EPUB books can be searched.</Hint>;

  const earliest = result?.earliest;
  const place = askedFrom && storyPlaceLabel({ ...askedFrom, seriesIndex: book.seriesIndex });
  return (
    <>
      <TermField label="Name or term" placeholder="A name or term" />
      {place && (
        <p className="flex items-start gap-2 px-6 pt-3 text-sm text-muted">
          <ShieldCheck aria-hidden size={16} className="mt-0.5 shrink-0" />
          <span>
            Searching up to your current spot in <span className="inline-block">{place}</span>
          </span>
        </p>
      )}
      {result && result.pendingIndexCount > 0 && (
        <PendingNote>
          {result.pendingIndexCount === 1
            ? 'One book is still being prepared. An earlier mention may show up.'
            : `${result.pendingIndexCount} books are still being prepared. An earlier mention may show up.`}
        </PendingNote>
      )}
      {hasFailed && <Hint>Couldn’t search. Try again.</Hint>}
      {!result && !hasFailed && (
        <Hint>{isSearching ? 'Searching…' : 'Type a name, or select one in the book.'}</Hint>
      )}
      {result && !earliest && <Hint>{`“${result.term}” doesn’t appear before this spot.`}</Hint>}
      {result && earliest && (
        // Another term must not keep the form of the last one.
        <Earliest key={result.term} term={result.term} mention={earliest} onJump={onJump} />
      )}
      {result && result.firstFive.length > 1 && (
        <section aria-label="First 5 mentions" className="mt-6">
          <div className="flex items-baseline justify-between gap-4 px-6 pb-1 text-sm text-muted">
            <h3 className="font-medium">First 5 mentions</h3>
            <p>
              {result.totalEarlierCount}
              {result.isCapped && '+'} so far
            </p>
          </div>
          <ol>
            {result.firstFive.map((mention) => (
              <li key={`${mention.bookId}-${mention.chapterIndex}-${mention.charOffset}`}>
                <button
                  type="button"
                  onClick={() => onJump(mention.bookId, mention)}
                  className="block w-full cursor-pointer px-6 py-2.5 text-left break-words -outline-offset-2 hover:bg-surface"
                >
                  <span className="block text-xs text-muted">{storyPlaceLabel(mention)}</span>
                  <span className="font-serif">
                    <ExcerptText excerpt={mention.excerpt} />
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
      {result && result.unsearchableBookCount > 0 && (
        <p className="px-6 pt-4 text-sm text-muted">
          {result.unsearchableBookCount === 1
            ? 'One earlier volume can’t be searched.'
            : `${result.unsearchableBookCount} earlier volumes can’t be searched.`}
        </p>
      )}
    </>
  );
}

const BUTTON =
  'flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-line px-4 text-sm font-medium hover:bg-surface';

function Earliest(props: { term: string; mention: Mention; onJump: Jump }) {
  const { term, mention, onJump } = props;
  const [isPinning, setIsPinning] = useState(false);
  return (
    <section aria-label="Earliest mention" className="px-6 pt-5">
      {mention.isHere && (
        <p className="mb-3 font-medium">This is the first time “{term}” is mentioned.</p>
      )}
      <h3 className="font-medium">{storyPlaceLabel(mention)}</h3>
      <p className="text-sm break-words text-muted">{mention.bookTitle}</p>
      <blockquote className="mt-3 border-l-4 border-accent pl-3 font-serif break-words whitespace-pre-line">
        <ExcerptText excerpt={mention.excerpt} />
      </blockquote>
      <div className="mt-4 flex flex-col gap-2">
        {!mention.isHere && (
          <button type="button" onClick={() => onJump(mention.bookId, mention)} className={BUTTON}>
            <BookOpen aria-hidden size={18} strokeWidth={1.75} />
            Jump to passage
          </button>
        )}
        {isPinning ? (
          <PinForm term={term} mention={mention} onDone={() => setIsPinning(false)} />
        ) : (
          <button type="button" onClick={() => setIsPinning(true)} className={BUTTON}>
            <Pin aria-hidden size={18} strokeWidth={1.75} />
            Pin to Series Glossary
          </button>
        )}
      </div>
    </section>
  );
}
