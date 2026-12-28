import { Trash2 } from 'lucide-react';
import { FloatingBox } from '@/components/common/FloatingBox';
import { IconButton } from '@/components/common/IconButton';
import type { Box } from '@/core/menu-placement';
import { useAnnotationStore } from '@/store/annotation-store';
import { useUiStore } from '@/store/ui-store';
import { HighlightFields } from './HighlightFields';

/** Opens next to a highlight that was tapped, or that was just created to write a note. */
export function HighlightEditor(props: { id: string; anchor: Box; startsWithNote: boolean }) {
  const highlight = useAnnotationStore((state) =>
    state.highlights.find(({ id }) => id === props.id),
  );
  const removeHighlight = useAnnotationStore((state) => state.removeHighlight);
  const closePanel = useUiStore((state) => state.closePanel);
  if (!highlight) return null;

  return (
    <FloatingBox anchor={props.anchor} role="dialog" label="Highlight">
      <div className="w-[min(21rem,calc(100vw-1rem))] p-2">
        <HighlightFields
          highlight={highlight}
          startsWithNote={props.startsWithNote}
          actions={(saveNote) => (
            <IconButton
              icon={Trash2}
              label="Delete highlight"
              onClick={() => {
                // Undo brings the note back, too.
                saveNote();
                closePanel();
                void removeHighlight(props.id);
              }}
            />
          )}
        />
        <div className="mt-1 -mb-1 flex justify-end">
          <button
            type="button"
            onClick={closePanel}
            className="min-h-11 cursor-pointer rounded-lg px-4 font-medium text-accent hover:bg-surface"
          >
            Done
          </button>
        </div>
      </div>
    </FloatingBox>
  );
}
