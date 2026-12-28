import { useId, useState, type SubmitEvent } from 'react';
import { FIELD } from '@/components/common/styles';
import { matchedSentence } from '@/core/search-text';
import type { Mention } from '@/services/search-service';
import { useGlossaryStore } from '@/store/glossary-store';
import { useSearchStore } from '@/store/search-store';

/** Adds a term to the glossary. Without a series there is none, so this also offers to create one. */
export function PinForm(props: { term: string; mention: Mention; onDone: () => void }) {
  const { mention, onDone } = props;
  const id = useId();
  const book = useSearchStore((state) => state.book);
  const pin = useGlossaryStore((state) => state.pin);
  const [term, setTerm] = useState(props.term);
  const [definition, setDefinition] = useState(() => matchedSentence(mention.excerpt));
  const [seriesName, setSeriesName] = useState(book?.title ?? '');
  const [isSaving, setIsSaving] = useState(false);
  if (!book) return null;
  const needsSeries = book.seriesId === null;
  const isComplete = term.trim() !== '' && (!needsSeries || seriesName.trim() !== '');

  const save = async () => {
    setIsSaving(true);
    const entry = {
      term,
      definition,
      sourceBookId: mention.bookId,
      sourceChapterIndex: mention.chapterIndex,
      sourceCfi: mention.locationCfi,
    };
    const isPinned = await pin(book, entry, seriesName);
    setIsSaving(false);
    if (isPinned) onDone();
  };
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (isComplete && !isSaving) void save();
  };

  return (
    <form
      aria-label="Pin to Series Glossary"
      onSubmit={onSubmit}
      className="flex flex-col gap-3 rounded-lg border border-line p-3"
    >
      <label className="text-sm text-muted" htmlFor={`${id}-term`}>
        Term
        <input
          id={`${id}-term`}
          type="text"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          className={`${FIELD} mt-1 h-11`}
        />
      </label>
      <label className="text-sm text-muted" htmlFor={`${id}-definition`}>
        Description
        <textarea
          id={`${id}-definition`}
          rows={4}
          value={definition}
          onChange={(event) => setDefinition(event.target.value)}
          className={`${FIELD} mt-1 resize-none py-2`}
        />
      </label>
      {needsSeries && (
        <div>
          <label className="text-sm text-muted" htmlFor={`${id}-series`}>
            Series
            <input
              id={`${id}-series`}
              type="text"
              aria-describedby={`${id}-hint`}
              value={seriesName}
              onChange={(event) => setSeriesName(event.target.value)}
              className={`${FIELD} mt-1 h-11`}
            />
          </label>
          <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
            This book belongs to no series yet. Pinning puts it into this one.
          </p>
        </div>
      )}
      <div className="flex justify-end gap-1">
        <button
          type="button"
          onClick={onDone}
          className="min-h-11 cursor-pointer rounded-lg px-3 text-muted hover:bg-surface"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!isComplete || isSaving}
          className="min-h-11 cursor-pointer rounded-lg px-3 font-medium text-accent hover:bg-surface disabled:cursor-default disabled:opacity-50"
        >
          {needsSeries ? 'Create series and pin' : 'Pin'}
        </button>
      </div>
    </form>
  );
}
