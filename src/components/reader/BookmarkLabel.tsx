import { Trash2 } from 'lucide-react';
import { IconButton } from '@/components/common/IconButton';
import { useDraft } from '@/components/common/use-draft';
import type { Bookmark } from '@/core/types';
import { useAnnotationStore } from '@/store/annotation-store';
import { useUiStore } from '@/store/ui-store';

/** The name of a bookmark. It is saved when the field closes. */
export function BookmarkLabelField(props: {
  bookmark: Bookmark;
  autoFocus: boolean;
  /** The reader pressed Enter. */
  onDone: () => void;
  /** Shows a button to remove the bookmark. The label is saved before, so that Undo brings it back. */
  onRemove?: () => void;
}) {
  const { id, label } = props.bookmark;
  const renameBookmark = useAnnotationStore((state) => state.renameBookmark);
  const [draft, setDraft, saveLabel] = useDraft(label, (text) => void renameBookmark(id, text));

  const field = (
    <input
      type="text"
      aria-label="Label"
      placeholder="Add a label"
      enterKeyHint="done"
      autoFocus={props.autoFocus}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        // Enter also accepts a word that is being typed in Japanese.
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) props.onDone();
      }}
      className="h-11 w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-base placeholder:text-muted"
    />
  );
  const { onRemove } = props;
  if (!onRemove) return field;
  return (
    <div className="-mr-2 flex items-center">
      {field}
      <IconButton
        icon={Trash2}
        label="Remove bookmark"
        onClick={() => {
          saveLabel();
          onRemove();
        }}
      />
    </div>
  );
}

/**
 * Appears once a page is bookmarked. Nothing has to be done with it: the bookmark is saved, and
 * reading on closes this. It is at the top, where no keyboard can cover it.
 */
export function BookmarkLabel({ id }: { id: string }) {
  const bookmark = useAnnotationStore((state) =>
    state.bookmarks.find((candidate) => candidate.id === id),
  );
  const removeBookmark = useAnnotationStore((state) => state.removeBookmark);
  const closePanel = useUiStore((state) => state.closePanel);
  if (!bookmark) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 top-14 z-30 pt-safe-4 px-safe-2">
      <div className="mx-auto flex max-w-3xl justify-end">
        <div
          role="dialog"
          aria-label="Bookmark"
          className="pointer-events-auto w-[min(21rem,100%)] animate-[fade-in_120ms_both] rounded-2xl border border-line bg-bg p-3 shadow-lg"
        >
          <p className="mb-2 font-medium">Page bookmarked</p>
          <BookmarkLabelField
            bookmark={bookmark}
            autoFocus={false}
            onDone={closePanel}
            onRemove={() => {
              closePanel();
              void removeBookmark(id);
            }}
          />
        </div>
      </div>
    </div>
  );
}
