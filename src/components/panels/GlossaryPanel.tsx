import { BookOpen, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IconButton } from '@/components/common/IconButton';
import type { JumpTarget } from '@/core/navigation-history';
import type { GlossaryCard } from '@/services/glossary-service';
import { useGlossaryStore } from '@/store/glossary-store';
import { useSearchStore } from '@/store/search-store';
import { GlossaryFields } from './GlossaryFields';

type Jump = (bookId: string, target: JumpTarget) => void;

/** Names and terms that the reader has pinned. All volumes of a series share them. */
export function GlossaryPanel({ onJump }: { onJump: Jump }) {
  const seriesId = useSearchStore((state) => state.book?.seriesId ?? null);
  const { cards, load } = useGlossaryStore();
  const loadedId = useGlossaryStore((state) => state.seriesId);
  const [editedId, setEditedId] = useState<string | null>(null);

  useEffect(() => {
    if (seriesId !== null) void load(seriesId);
  }, [load, seriesId]);

  const shown = seriesId === null ? [] : loadedId === seriesId ? cards : null;
  if (!shown) return null;
  if (shown.length === 0) {
    return (
      <div className="px-6 py-4 text-muted">
        <p>Nothing pinned yet.</p>
        <p className="mt-2 text-sm">
          Look up the first mention of a name, and pin it to remember who that was.
        </p>
      </div>
    );
  }
  return (
    <ul>
      {shown.map((card) => (
        <li key={card.id} className="border-b border-line px-6 py-3 last:border-b-0">
          {editedId === card.id ? (
            <GlossaryFields card={card} onDone={() => setEditedId(null)} />
          ) : (
            <Card card={card} onEdit={() => setEditedId(card.id)} onJump={onJump} />
          )}
        </li>
      ))}
    </ul>
  );
}

function Card(props: { card: GlossaryCard; onEdit: () => void; onJump: Jump }) {
  const { card, onEdit, onJump } = props;
  const { sourceBookId, sourceCfi, sourceTitle } = card;
  const remove = useGlossaryStore((state) => state.remove);
  return (
    <article aria-label={card.term}>
      <div className="-mr-3 flex items-center">
        <h3 className="min-w-0 grow font-serif text-lg break-words">{card.term}</h3>
        <IconButton icon={Pencil} label="Edit entry" onClick={onEdit} />
        <IconButton icon={Trash2} label="Delete entry" onClick={() => void remove(card.id)} />
      </div>
      {card.definition && <p className="break-words whitespace-pre-line">{card.definition}</p>}
      {sourceBookId !== null && sourceCfi !== null && sourceTitle !== null && (
        <button
          type="button"
          onClick={() => onJump(sourceBookId, sourceCfi)}
          className="flex min-h-11 max-w-full cursor-pointer items-center gap-2 text-left text-sm text-accent"
        >
          <BookOpen aria-hidden size={16} strokeWidth={1.75} className="shrink-0" />
          <span className="truncate">{sourceTitle}</span>
        </button>
      )}
    </article>
  );
}
