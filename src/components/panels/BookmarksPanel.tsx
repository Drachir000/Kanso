import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { BookmarkLabelField } from '@/components/reader/BookmarkLabel';
import { describeBookmark } from '@/core/annotation-export';
import { formatDateTime } from '@/core/date-format';
import type { Bookmark } from '@/core/types';
import { useAnnotationStore } from '@/store/annotation-store';

/** All bookmarks of the open book, in the order of its pages. */
export function BookmarksPanel({ onJump }: { onJump: (bookmark: Bookmark) => void }) {
  const bookmarks = useAnnotationStore((state) => state.bookmarks);
  const removeBookmark = useAnnotationStore((state) => state.removeBookmark);
  const [editedId, setEditedId] = useState<string | null>(null);

  if (bookmarks.length === 0) {
    return (
      <div className="px-6 py-4 text-muted">
        <p>No bookmarks yet.</p>
        <p className="mt-2 text-sm">Tap the bookmark at the top of a page to add one.</p>
      </div>
    );
  }
  return (
    <ul>
      {bookmarks.map((bookmark) => (
        <li key={bookmark.id} className="border-b border-line last:border-b-0">
          {editedId === bookmark.id && (
            <div className="px-6 pt-3">
              <BookmarkLabelField bookmark={bookmark} autoFocus onDone={() => setEditedId(null)} />
            </div>
          )}
          <div className="flex items-start">
            <Entry bookmark={bookmark} onJump={onJump} />
            <span className="flex shrink-0 pt-1 pr-2">
              <IconButton
                icon={Pencil}
                label="Edit label"
                onClick={() => setEditedId(editedId === bookmark.id ? null : bookmark.id)}
              />
              <IconButton
                icon={Trash2}
                label="Delete bookmark"
                onClick={() => void removeBookmark(bookmark.id)}
              />
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Entry(props: { bookmark: Bookmark; onJump: (bookmark: Bookmark) => void }) {
  const { bookmark, onJump } = props;
  const { name, place } = describeBookmark(bookmark);
  const details = [place, formatDateTime(bookmark.createdAt)].filter(Boolean).join(' · ');
  return (
    <button
      type="button"
      onClick={() => onJump(bookmark)}
      className="min-w-0 grow cursor-pointer py-3 pl-6 text-left break-words -outline-offset-2"
    >
      <span className="block font-medium">{name}</span>
      <span className="block text-xs text-muted">{details}</span>
      {bookmark.excerpt && (
        <span className="mt-1 line-clamp-2 text-sm text-muted">{bookmark.excerpt}</span>
      )}
    </button>
  );
}
