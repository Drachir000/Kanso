import { Copy, History, NotebookPen, Search, type LucideIcon } from 'lucide-react';
import { FloatingBox } from '@/components/common/FloatingBox';
import { IconButton } from '@/components/common/IconButton';
import { termFromSelection } from '@/core/search-text';
import { useAnnotationStore } from '@/store/annotation-store';
import { useReaderStore } from '@/store/reader-store';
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
  const canSearch = useReaderStore((state) => state.book?.format === 'epub');
  const lookUp = useReaderStore((state) => state.lookUp);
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
    ...(canSearch && termFromSelection(text)
      ? [
          { label: 'First mention', icon: History, run: () => lookUp('first-mention') },
          { label: 'Search', icon: Search, run: () => lookUp('search') },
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
      <div
        onMouseDown={(event) => event.preventDefault()}
        className="flex flex-col divide-line px-1 max-sm:divide-y sm:flex-row sm:items-center sm:divide-x"
      >
        {canHighlight && (
          <div className="sm:pr-1">
            <ColorSwatches
              value={highlights.find((highlight) => highlight.cfiRange === cfiRange)?.color}
              onSelect={(color) => void highlightSelection(color)}
            />
          </div>
        )}
        {/* A phone is too narrow for a single row. */}
        <div className={`flex justify-between ${canHighlight ? 'sm:pl-1' : ''}`}>
          {actions.map(({ label, icon, run }) => (
            <IconButton key={label} icon={icon} label={label} onClick={run} />
          ))}
        </div>
      </div>
    </FloatingBox>
  );
}
