import { create } from 'zustand';
import { compareBookmarks, compareHighlights } from '@/core/annotation-export';
import type { HighlightColor } from '@/core/highlight-colors';
import type { Book, Bookmark, Highlight } from '@/core/types';
import type { TextSelection } from '@/engines/epub/foliate-wrapper';
import {
  copyText,
  createBookmark,
  createHighlight,
  deleteBookmark,
  deleteHighlight,
  exportAnnotations,
  ExportUnavailableError,
  insertBookmark,
  insertHighlight,
  listBookmarks,
  listHighlights,
  updateBookmarkLabel,
  updateHighlight,
} from '@/services/annotation-service';
import { useUiStore } from './ui-store';

interface AnnotationData {
  /** The open book, which everything here belongs to. */
  bookId: string | null;
  /** In reading order, like the highlights. */
  bookmarks: readonly Bookmark[];
  highlights: readonly Highlight[];
  /** The text that the reader has selected on the page. */
  selection: TextSelection | null;
}

type NewBookmark = Pick<Bookmark, 'chapterTitle' | 'excerpt'> &
  ({ locationCfi: string } | { pageIndex: number });

interface AnnotationState extends AnnotationData {
  /** For highlights that are created together with a note. */
  lastColor: HighlightColor;
  /** Loads everything about a book. Returns a function that forgets it again. */
  openAnnotations: (bookId: string) => () => void;
  setSelection: (selection: TextSelection | null) => void;
  /** Saves a bookmark at once and then offers to label it. */
  addBookmark: (bookmark: NewBookmark) => Promise<void>;
  renameBookmark: (id: string, label: string) => Promise<void>;
  removeBookmark: (id: string) => Promise<void>;
  /** Highlights the selected text, or changes the colour if it already is. */
  highlightSelection: (color: HighlightColor) => Promise<void>;
  /** The same in the last colour, and opens the highlight to write a note. */
  annotateSelection: () => Promise<void>;
  changeHighlight: (
    id: string,
    changes: Partial<Pick<Highlight, 'color' | 'note'>>,
  ) => Promise<void>;
  removeHighlight: (id: string) => Promise<void>;
  copy: (text: string) => Promise<void>;
  exportNotebook: (book: Pick<Book, 'id' | 'title' | 'author'>) => Promise<void>;
}

const CLOSED: AnnotationData = { bookId: null, bookmarks: [], highlights: [], selection: null };

const notify = (...message: Parameters<ReturnType<typeof useUiStore.getState>['showToast']>) =>
  useUiStore.getState().showToast(...message);

/** Runs a change and tells the reader if it failed. Resolves to whether it worked. */
async function attempt(change: () => Promise<unknown>, failure: string): Promise<boolean> {
  try {
    await change();
    return true;
  } catch (error) {
    console.error(failure, error);
    notify(failure);
    return false;
  }
}

/** Bookmarks, highlights and notes of the open book. The database always changes first. */
export const useAnnotationStore = create<AnnotationState>()((set, get) => {
  /** A second tap on a button must not save the same thing twice. */
  let isCreating = false;
  const create = async (save: () => Promise<void>, failure: string): Promise<void> => {
    if (isCreating) return;
    isCreating = true;
    await attempt(save, failure);
    isCreating = false;
  };

  /**
   * Runs changes in the order they were made. Deleting a note that was just typed has to wait until
   * that is saved, or undoing it would bring back the old text.
   */
  let lastChange: Promise<unknown> = Promise.resolve();
  const inOrder = (change: () => Promise<void>): Promise<void> => {
    const result = lastChange.then(change);
    lastChange = result.catch(() => undefined);
    return result;
  };

  /** Changes what is on the screen, unless another book was opened in the meantime. */
  const update = (bookId: string, change: (state: AnnotationData) => Partial<AnnotationData>) => {
    if (get().bookId === bookId) set(change);
  };

  const showBookmark = (bookmark: Bookmark) =>
    update(bookmark.bookId, ({ bookmarks }) => ({
      bookmarks: [...bookmarks, bookmark].sort(compareBookmarks),
    }));
  const showHighlight = (highlight: Highlight) =>
    update(highlight.bookId, ({ highlights }) => ({
      highlights: [...highlights.filter(({ id }) => id !== highlight.id), highlight].sort(
        compareHighlights,
      ),
    }));

  /** Resolves to the highlight, or to null if it could not be saved. */
  const saveSelection = async (color: HighlightColor): Promise<Highlight | null> => {
    const { bookId, selection, highlights, changeHighlight } = get();
    if (!bookId || !selection) return null;
    set({ lastColor: color });
    const existing = highlights.find(({ cfiRange }) => cfiRange === selection.cfiRange);
    if (existing) {
      if (existing.color !== color) await changeHighlight(existing.id, { color });
      return existing;
    }
    let created: Highlight | null = null;
    await create(async () => {
      created = await createHighlight({
        bookId,
        cfiRange: selection.cfiRange,
        chapterIndex: selection.chapterIndex,
        chapterTitle: selection.chapterTitle,
        selectedText: selection.text,
        color,
      });
      showHighlight(created);
    }, 'Couldn’t save the highlight.');
    return created;
  };

  return {
    ...CLOSED,
    lastColor: 'amber',

    openAnnotations: (bookId) => {
      let closed = false;
      set({ ...CLOSED, bookId });
      void attempt(async () => {
        const [bookmarks, highlights] = await Promise.all([
          listBookmarks(bookId),
          listHighlights(bookId),
        ]);
        if (!closed) update(bookId, () => ({ bookmarks, highlights }));
      }, 'Couldn’t load your bookmarks and highlights.');
      return () => {
        closed = true;
        if (get().bookId === bookId) set(CLOSED);
      };
    },

    setSelection: (selection) => set({ selection }),

    addBookmark: async (bookmark) => {
      const { bookId } = get();
      if (!bookId) return;
      await create(async () => {
        const created = await createBookmark({ bookId, ...bookmark });
        if (get().bookId !== bookId) return;
        showBookmark(created);
        useUiStore.getState().openPanel({ kind: 'bookmark', id: created.id });
      }, 'Couldn’t save the bookmark.');
    },

    renameBookmark: (id, label) =>
      inOrder(async () => {
        const bookmark = get().bookmarks.find((candidate) => candidate.id === id);
        const trimmed = label.trim();
        if (!bookmark || bookmark.label === trimmed) return;
        await attempt(async () => {
          await updateBookmarkLabel(id, trimmed);
          update(bookmark.bookId, ({ bookmarks }) => ({
            bookmarks: bookmarks.map((other) =>
              other.id === id ? { ...other, label: trimmed } : other,
            ),
          }));
        }, 'Couldn’t save the label.');
      }),

    removeBookmark: (id) =>
      inOrder(async () => {
        const bookmark = get().bookmarks.find((candidate) => candidate.id === id);
        if (!bookmark) return;
        const isDeleted = await attempt(async () => {
          await deleteBookmark(id);
          update(bookmark.bookId, ({ bookmarks }) => ({
            bookmarks: bookmarks.filter((other) => other.id !== id),
          }));
        }, 'Couldn’t delete the bookmark.');
        if (!isDeleted) return;
        notify('Bookmark deleted.', {
          label: 'Undo',
          run: () =>
            void attempt(async () => {
              await insertBookmark(bookmark);
              showBookmark(bookmark);
            }, 'Couldn’t bring the bookmark back.'),
        });
      }),

    highlightSelection: async (color) => {
      const highlight = await saveSelection(color);
      const { panel, closePanel } = useUiStore.getState();
      if (highlight && panel?.kind === 'selection') closePanel();
    },

    annotateSelection: async () => {
      const { selection, highlights, lastColor } = get();
      if (!selection) return;
      // A note must not change the colour of a highlight that is already there.
      const existing = highlights.find(({ cfiRange }) => cfiRange === selection.cfiRange);
      const highlight = existing ?? (await saveSelection(lastColor));
      if (!highlight) return;
      useUiStore.getState().replacePanel({
        kind: 'highlight',
        id: highlight.id,
        anchor: selection.rect,
        startsWithNote: true,
      });
    },

    changeHighlight: (id, changes) =>
      inOrder(async () => {
        const highlight = get().highlights.find((candidate) => candidate.id === id);
        if (!highlight) return;
        const color = changes.color ?? highlight.color;
        const note = (changes.note ?? highlight.note).trim();
        if (color === highlight.color && note === highlight.note) return;
        await attempt(async () => {
          await updateHighlight(id, changes);
          if (changes.color) set({ lastColor: changes.color });
          update(highlight.bookId, ({ highlights }) => ({
            highlights: highlights.map((other) =>
              other.id === id ? { ...other, color, note } : other,
            ),
          }));
        }, 'Couldn’t save the change.');
      }),

    removeHighlight: (id) =>
      inOrder(async () => {
        const highlight = get().highlights.find((candidate) => candidate.id === id);
        if (!highlight) return;
        const isDeleted = await attempt(async () => {
          await deleteHighlight(id);
          update(highlight.bookId, ({ highlights }) => ({
            highlights: highlights.filter((other) => other.id !== id),
          }));
        }, 'Couldn’t delete the highlight.');
        if (!isDeleted) return;
        notify(highlight.note ? 'Highlight and note deleted.' : 'Highlight deleted.', {
          label: 'Undo',
          run: () =>
            void attempt(async () => {
              await insertHighlight(highlight);
              showHighlight(highlight);
            }, 'Couldn’t bring the highlight back.'),
        });
      }),

    copy: async (text) => {
      if (await attempt(() => copyText(text), 'Couldn’t copy the text.')) notify('Copied.');
    },

    exportNotebook: async (book) => {
      try {
        notify(`Saved as ${await exportAnnotations(book)}`);
      } catch (error) {
        console.error('Could not export the notebook', error);
        const isTooOld = error instanceof ExportUnavailableError;
        notify(isTooOld ? 'Saving files requires Android 11.' : 'Couldn’t save the file.');
      }
    },
  };
});
