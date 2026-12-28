import type { ReactNode } from 'react';
import { Modal } from '@/components/common/Modal';
import { Tabs } from '@/components/common/Tabs';
import { Toast } from '@/components/common/Toast';
import type { Bookmark } from '@/core/types';
import type { LibraryBook } from '@/services/library-service';
import { useComicStore } from '@/store/comic-store';
import { useReaderStore } from '@/store/reader-store';
import { useUiStore, type Panel } from '@/store/ui-store';
import { BookmarksPanel } from './BookmarksPanel';
import { NotebookPanel } from './NotebookPanel';
import { TocPanel } from './TocPanel';

const TABS = [
  { value: 'toc', label: 'Contents' },
  { value: 'bookmarks', label: 'Bookmarks' },
  { value: 'notebook', label: 'Notebook' },
] as const;
type Tab = (typeof TABS)[number]['value'];

const TITLES: Readonly<Record<Tab, string>> = {
  toc: 'Table of contents',
  bookmarks: 'Bookmarks',
  notebook: 'Notebook',
};

/** Whether a panel is a part of the drawer, and which one. */
export const bookPanelTab = (panel: Panel | null): Tab | null =>
  TABS.find(({ value }) => value === panel?.kind)?.value ?? null;

/** All places in an ebook that the reader can jump to. */
export function BookPanel({ book, tab }: { book: LibraryBook; tab: Tab }) {
  const jumpTo = useReaderStore((state) => state.jumpTo);
  const setHudVisible = useReaderStore((state) => state.setHudVisible);
  const { closePanel, replacePanel } = useUiStore.getState();

  const jump = (target: string) => {
    closePanel();
    setHudVisible(false);
    void jumpTo(target);
  };
  return (
    <Drawer title={TITLES[tab]}>
      <Tabs
        label="Places in the book"
        tabs={TABS}
        value={tab}
        onChange={(kind) => replacePanel({ kind })}
        isFlush
      >
        {tab === 'toc' && <TocPanel onJump={jump} />}
        {tab === 'bookmarks' && (
          <BookmarksPanel onJump={({ locationCfi }) => locationCfi !== null && jump(locationCfi)} />
        )}
        {tab === 'notebook' && (
          <NotebookPanel book={book} onJump={({ cfiRange }) => jump(cfiRange)} />
        )}
      </Tabs>
    </Drawer>
  );
}

/** Comics have pages only, so bookmarks are all there is. */
export function ComicBookmarksPanel() {
  const jumpToBookmark = useComicStore((state) => state.jumpToBookmark);
  const setHudVisible = useComicStore((state) => state.setHudVisible);
  const onJump = ({ pageIndex }: Bookmark) => {
    if (pageIndex === null) return;
    useUiStore.getState().closePanel();
    setHudVisible(false);
    jumpToBookmark(pageIndex);
  };
  return (
    <Drawer title={TITLES.bookmarks}>
      <div className="h-full overflow-y-auto overscroll-contain pb-safe-4">
        <h2 className="px-6 pt-4 pb-2 font-serif text-xl">{TITLES.bookmarks}</h2>
        <BookmarksPanel onJump={onJump} />
      </div>
    </Drawer>
  );
}

function Drawer({ title, children }: { title: string; children: ReactNode }) {
  const closePanel = useUiStore((state) => state.closePanel);
  return (
    <Modal label={title} placement="right" onClose={closePanel}>
      <div className="h-full pt-safe-2">{children}</div>
      {/* The one of the app is covered by this dialog. */}
      <Toast />
    </Modal>
  );
}
