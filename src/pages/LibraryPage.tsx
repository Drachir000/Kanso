import { LayoutGrid, List, Plus, Settings } from 'lucide-react';
import { useEffect } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { BookActionsDialog } from '@/components/library/BookActionsDialog';
import { BookGrid } from '@/components/library/BookGrid';
import { ContinueReading } from '@/components/library/ContinueReading';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';

export function LibraryPage({ savesData }: { savesData: boolean }) {
  const { books, view, isImporting, refresh, importBooks, setView } = useLibraryStore();
  const openPage = useUiStore((state) => state.openPage);
  const panel = useUiStore((state) => state.panel);
  const hasBooks = books !== null && books.length > 0;
  const selected =
    panel?.kind === 'book-actions' && books?.find((book) => book.id === panel.bookId);

  useEffect(() => void refresh(), [refresh]);

  return (
    <SafeAreaFrame
      header={
        <>
          <h1 className="grow font-serif text-2xl">Library</h1>
          {hasBooks && (
            <>
              <IconButton
                icon={view === 'grid' ? List : LayoutGrid}
                label={view === 'grid' ? 'Show as list' : 'Show as grid'}
                onClick={() => void setView(view === 'grid' ? 'list' : 'grid')}
              />
              <IconButton
                icon={Plus}
                label="Import book"
                disabled={isImporting}
                onClick={() => void importBooks()}
              />
            </>
          )}
          <IconButton
            icon={Settings}
            label="Settings"
            onClick={() => openPage({ page: 'settings' })}
          />
        </>
      }
    >
      {!savesData && (
        <p role="status" className="my-2 rounded-lg border border-line bg-surface p-4 text-sm">
          This browser window can’t save data. Anything you do here is gone once you close it. Use a
          regular window to keep your library.
        </p>
      )}
      {hasBooks && (
        <div className="pt-2">
          <ContinueReading books={books} />
          <h2 className="mb-1 font-medium">All books</h2>
          <BookGrid books={books} view={view} />
        </div>
      )}
      {books?.length === 0 && (
        <div className="m-auto flex max-w-xs flex-col items-center py-16 text-center">
          <p className="font-serif text-xl">Your library is empty</p>
          <p className="mt-2 text-balance text-muted">Books you add will appear here.</p>
          <button
            type="button"
            disabled={isImporting}
            onClick={() => void importBooks()}
            className="mt-6 min-h-12 cursor-pointer rounded-lg bg-ink px-5 font-medium text-bg disabled:cursor-default disabled:opacity-50"
          >
            Import book
          </button>
        </div>
      )}
      {selected && <BookActionsDialog key={selected.id} book={selected} />}
    </SafeAreaFrame>
  );
}
