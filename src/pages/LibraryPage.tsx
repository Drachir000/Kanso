import { BookMarked, LayoutGrid, List, Plus } from 'lucide-react';
import { useEffect } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { MAIN_BUTTON } from '@/components/common/styles';
import { Tabs } from '@/components/common/Tabs';
import { BookList } from '@/components/library/BookList';
import { ContinueReading } from '@/components/library/ContinueReading';
import { LibraryDialogs } from '@/components/library/LibraryDialogs';
import { SeriesDetail } from '@/components/library/SeriesDetail';
import { SeriesView } from '@/components/library/SeriesView';
import { ShelfDetail, ShelfManager } from '@/components/library/ShelfManager';
import { hasActiveFilter } from '@/core/library-filter';
import type { LibraryBook } from '@/services/library-service';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore, type Route } from '@/store/ui-store';

type LibraryRoute = Extract<Route, { page: 'library' | 'series' | 'shelves' }>;

/** All books, and the series and shelves that they are in. */
export function LibraryPage({ route, savesData }: { route: LibraryRoute; savesData: boolean }) {
  const refresh = useLibraryStore((state) => state.refresh);
  useEffect(() => void refresh(), [refresh]);

  return (
    <>
      {route.page === 'series' && route.seriesId ? (
        <SeriesDetail key={route.seriesId} seriesId={route.seriesId} />
      ) : route.page === 'shelves' && route.shelfId ? (
        <ShelfDetail shelfId={route.shelfId} />
      ) : (
        <Overview tab={route.page} savesData={savesData} />
      )}
      <LibraryDialogs />
    </>
  );
}

const TABS = [
  { value: 'library', label: 'All Books' },
  { value: 'series', label: 'Series' },
  { value: 'shelves', label: 'Shelves' },
] as const;
type Tab = (typeof TABS)[number]['value'];

function Overview({ tab, savesData }: { tab: Tab; savesData: boolean }) {
  const { books, view, activity, importBooks, setView } = useLibraryStore();
  const openSection = useUiStore((state) => state.openSection);
  const openPanel = useUiStore((state) => state.openPanel);
  const hasBooks = books !== null && books.length > 0;

  return (
    <SafeAreaFrame
      header={
        <>
          <h1 className="grow font-serif text-2xl">Library</h1>
          {hasBooks && (
            <>
              {tab === 'library' && (
                <IconButton
                  icon={view === 'grid' ? List : LayoutGrid}
                  label={view === 'grid' ? 'Show as list' : 'Show as grid'}
                  onClick={() => void setView(view === 'grid' ? 'list' : 'grid')}
                />
              )}
              <IconButton
                icon={BookMarked}
                label="Saved words"
                onClick={() => openPanel({ kind: 'vocabulary' })}
              />
              <IconButton
                icon={Plus}
                label="Import book"
                disabled={activity !== null}
                onClick={() => void importBooks()}
              />
            </>
          )}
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
        <Tabs
          label="Library"
          tabs={TABS}
          value={tab}
          onChange={(page) => openSection({ page })}
          isPage
        >
          {tab === 'library' && <AllBooks books={books} />}
          {tab === 'series' && <SeriesView />}
          {tab === 'shelves' && <ShelfManager />}
        </Tabs>
      )}
      {books?.length === 0 && (
        <div className="m-auto flex max-w-xs flex-col items-center py-16 text-center">
          <p className="font-serif text-xl">Your library is empty</p>
          <p className="mt-2 text-balance text-muted">Books you add will appear here.</p>
          <button
            type="button"
            disabled={activity !== null}
            onClick={() => void importBooks()}
            className={`mt-6 ${MAIN_BUTTON}`}
          >
            Import book
          </button>
        </div>
      )}
    </SafeAreaFrame>
  );
}

function AllBooks({ books }: { books: readonly LibraryBook[] }) {
  // Whoever is looking for something wants to see what was found.
  const isLooking = useLibraryStore(
    ({ query, filters }) => query.trim() !== '' || hasActiveFilter(filters),
  );
  return (
    <>
      {!isLooking && <ContinueReading books={books} />}
      <BookList books={books} label="All books" />
    </>
  );
}
