import { Download, Pencil, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { accentOf } from '@/components/reader/ColorSwatches';
import { HighlightFields } from '@/components/reader/HighlightFields';
import { formatDateTime } from '@/core/date-format';
import {
  HIGHLIGHT_COLOR_NAMES,
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from '@/core/highlight-colors';
import type { Book, Highlight } from '@/core/types';
import { useAnnotationStore } from '@/store/annotation-store';

/** All highlights and notes of the open book, in reading order. */
export function NotebookPanel(props: {
  book: Pick<Book, 'id' | 'title' | 'author'>;
  onJump: (highlight: Highlight) => void;
}) {
  const { highlights, bookmarks, exportNotebook } = useAnnotationStore();
  const [chosen, setChosen] = useState<HighlightColor | null>(null);
  const [editedId, setEditedId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const usedColors = HIGHLIGHT_COLORS.filter((color) =>
    highlights.some((highlight) => highlight.color === color),
  );
  // The last highlight of the chosen colour may just have been deleted.
  const filter = chosen && usedColors.includes(chosen) ? chosen : null;
  // The one that is being edited must not disappear while its colour is changed.
  const shown = highlights.filter(
    ({ id, color }) => filter === null || color === filter || id === editedId,
  );

  const onExport = async () => {
    setIsExporting(true);
    await exportNotebook(props.book);
    setIsExporting(false);
  };

  return (
    <>
      <div className="flex flex-col gap-3 px-6 pt-2 pb-3">
        {highlights.length === 0 && (
          <div className="text-muted">
            <p>No highlights yet.</p>
            <p className="mt-2 text-sm">Select text in the book to highlight it or add a note.</p>
          </div>
        )}
        {usedColors.length > 1 && (
          <div role="group" aria-label="Show highlights" className="flex flex-wrap gap-2">
            <FilterPill isChosen={filter === null} onChoose={() => setChosen(null)}>
              All
            </FilterPill>
            {usedColors.map((color) => (
              <FilterPill
                key={color}
                isChosen={filter === color}
                onChoose={() => setChosen(filter === color ? null : color)}
              >
                <span
                  style={{ backgroundColor: accentOf(color) }}
                  className="size-3.5 rounded-full"
                />
                {HIGHLIGHT_COLOR_NAMES[color]}
              </FilterPill>
            ))}
          </div>
        )}
        {highlights.length + bookmarks.length > 0 && (
          <button
            type="button"
            disabled={isExporting}
            onClick={() => void onExport()}
            className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-line px-4 text-sm font-medium hover:bg-surface disabled:cursor-default disabled:opacity-50"
          >
            <Download aria-hidden size={18} strokeWidth={1.75} />
            Export Markdown
          </button>
        )}
      </div>
      <ul>
        {shown.map((highlight, index) => (
          <li key={highlight.id}>
            {highlight.chapterTitle &&
              highlight.chapterTitle !== shown[index - 1]?.chapterTitle && (
                <h3 className="px-6 pt-4 pb-1 text-sm font-medium break-words text-muted">
                  {highlight.chapterTitle}
                </h3>
              )}
            <Entry
              highlight={highlight}
              isEdited={editedId === highlight.id}
              onEdit={(isEdited) => setEditedId(isEdited ? highlight.id : null)}
              onJump={() => props.onJump(highlight)}
            />
          </li>
        ))}
      </ul>
    </>
  );
}

function FilterPill(props: { isChosen: boolean; onChoose: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={props.isChosen}
      onClick={props.onChoose}
      className="flex h-10 cursor-pointer items-center gap-2 rounded-full border border-line px-3.5 text-sm aria-pressed:border-accent aria-pressed:bg-surface aria-pressed:font-medium"
    >
      {props.children}
    </button>
  );
}

function Entry(props: {
  highlight: Highlight;
  isEdited: boolean;
  onEdit: (isEdited: boolean) => void;
  onJump: () => void;
}) {
  const { highlight, isEdited, onEdit } = props;
  const removeHighlight = useAnnotationStore((state) => state.removeHighlight);
  return (
    <article className="px-6 py-3">
      <button
        type="button"
        onClick={props.onJump}
        className="block w-full cursor-pointer text-left break-words"
      >
        <span
          style={{ borderColor: accentOf(highlight.color) }}
          className="line-clamp-6 border-l-4 pl-3 font-serif whitespace-pre-line"
        >
          {highlight.selectedText}
        </span>
      </button>
      {isEdited ? (
        <div className="mt-2">
          <HighlightFields
            highlight={highlight}
            startsWithNote
            actions={() => (
              <button
                type="button"
                onClick={() => onEdit(false)}
                className="min-h-11 cursor-pointer rounded-lg px-3 font-medium text-accent hover:bg-surface"
              >
                Done
              </button>
            )}
          />
        </div>
      ) : (
        <>
          {highlight.note && (
            <p className="mt-2 text-sm break-words whitespace-pre-line">{highlight.note}</p>
          )}
          <div className="-mr-3 flex items-center">
            <p className="grow text-xs text-muted">{formatDateTime(highlight.createdAt)}</p>
            <IconButton
              icon={Pencil}
              label={highlight.note ? 'Edit note' : 'Add note'}
              onClick={() => onEdit(true)}
            />
            <IconButton
              icon={Trash2}
              label="Delete highlight"
              onClick={() => void removeHighlight(highlight.id)}
            />
          </div>
        </>
      )}
    </article>
  );
}
