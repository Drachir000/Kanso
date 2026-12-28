import type { ReactNode } from 'react';
import { useDraft } from '@/components/common/use-draft';
import type { Highlight } from '@/core/types';
import { useAnnotationStore } from '@/store/annotation-store';
import { ColorSwatches } from './ColorSwatches';

/** Colour and note of a highlight. There is no button to save, since closing does that. */
export function HighlightFields(props: {
  highlight: Highlight;
  startsWithNote: boolean;
  /** Next to the colours. `saveNote` saves what was typed so far. */
  actions: (saveNote: () => void) => ReactNode;
}) {
  const { id, color, note } = props.highlight;
  const changeHighlight = useAnnotationStore((state) => state.changeHighlight);
  const [draft, setDraft, saveNote] = useDraft(
    note,
    (text) => void changeHighlight(id, { note: text }),
  );

  return (
    <>
      <div className="flex items-center justify-between gap-1">
        <ColorSwatches
          value={color}
          onSelect={(chosen) => void changeHighlight(id, { color: chosen })}
        />
        {props.actions(saveNote)}
      </div>
      <textarea
        aria-label="Note"
        placeholder="Add a note"
        rows={3}
        autoFocus={props.startsWithNote}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        className="mt-1 block w-full resize-none rounded-lg border border-line bg-surface px-3 py-2 text-base placeholder:text-muted"
      />
    </>
  );
}
