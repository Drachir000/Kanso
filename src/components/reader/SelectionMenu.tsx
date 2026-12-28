import { Copy, NotebookPen, type LucideIcon } from 'lucide-react';
import { FloatingBox } from '@/components/common/FloatingBox';
import { IconButton } from '@/components/common/IconButton';
import { useAnnotationStore } from '@/store/annotation-store';
import { useUiStore } from '@/store/ui-store';
import { ColorSwatches } from './ColorSwatches';

interface SelectionAction {
  label: string;
  icon: LucideIcon;
  run: () => void;
}

/**
 * What can be done with the selected text. Works with what was selected when it opened, because
 * browsers may drop a selection as soon as something else is touched.
 */
export function SelectionMenu() {
  const { selection, highlights, highlightSelection, annotateSelection, copy } =
    useAnnotationStore();
  const closePanel = useUiStore((state) => state.closePanel);
  if (!selection) return null;
  const { canHighlight, cfiRange, rect, text } = selection;

  // New features for selected text only need another entry here.
  const actions: SelectionAction[] = [
    ...(canHighlight
      ? [
          {
            label: 'Highlight and add note',
            icon: NotebookPen,
            run: () => void annotateSelection(),
          },
        ]
      : []),
    {
      label: 'Copy',
      icon: Copy,
      run: () => {
        void copy(text);
        closePanel();
      },
    },
  ];

  return (
    <FloatingBox anchor={rect} role="toolbar" label="Selected text">
      {/* Keeps the focus, and with it the selection, in the text. */}
      <div onMouseDown={(event) => event.preventDefault()} className="flex items-center px-1">
        {canHighlight && (
          <>
            <ColorSwatches
              value={highlights.find((highlight) => highlight.cfiRange === cfiRange)?.color}
              onSelect={(color) => void highlightSelection(color)}
            />
            <span aria-hidden className="mx-1 h-6 border-l border-line" />
          </>
        )}
        {actions.map(({ label, icon, run }) => (
          <IconButton key={label} icon={icon} label={label} onClick={run} />
        ))}
      </div>
    </FloatingBox>
  );
}
