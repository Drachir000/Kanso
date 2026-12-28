import { useDraft } from '@/components/common/use-draft';
import type { GlossaryCard } from '@/services/glossary-service';
import { useGlossaryStore } from '@/store/glossary-store';

export const FIELD =
  'block w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-base text-ink placeholder:text-muted';

/** Edits an entry. There is no button to save, since closing does that. */
export function GlossaryFields({ card, onDone }: { card: GlossaryCard; onDone: () => void }) {
  const change = useGlossaryStore((state) => state.change);
  const [term, setTerm] = useDraft(card.term, (text) => void change(card.id, { term: text }));
  const [definition, setDefinition] = useDraft(
    card.definition,
    (text) => void change(card.id, { definition: text }),
  );
  return (
    <div className="flex flex-col gap-2">
      <input
        type="text"
        aria-label="Term"
        autoFocus
        value={term}
        onChange={(event) => setTerm(event.target.value)}
        onKeyDown={(event) => {
          // Enter also accepts a word that is being typed in Japanese.
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) onDone();
        }}
        className={`${FIELD} h-11`}
      />
      <textarea
        aria-label="Description"
        placeholder="Who or what is it?"
        rows={4}
        value={definition}
        onChange={(event) => setDefinition(event.target.value)}
        className={`${FIELD} resize-none py-2`}
      />
      <button
        type="button"
        onClick={onDone}
        className="min-h-11 cursor-pointer self-end rounded-lg px-3 font-medium text-accent hover:bg-surface"
      >
        Done
      </button>
    </div>
  );
}
