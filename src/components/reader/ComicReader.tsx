import { Bookmark, List, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { ComicBookmarksPanel } from '@/components/panels/BookPanel';
import type { LibraryBook } from '@/services/library-service';
import { useAnnotationStore } from '@/store/annotation-store';
import { findPageBookmark, useComicMode, useComicStore } from '@/store/comic-store';
import { isFloating, useUiStore } from '@/store/ui-store';
import { BookmarkLabel } from './BookmarkLabel';
import { ComicViewport } from './ComicViewport';
import { describePages } from './page-label';
import { ReaderHud, Scrubber } from './ReaderHud';
import { OpeningMessage, ReaderProblem } from './ReaderMessages';
import { ComicSettingsSheet } from './SettingsSheet';
import { useImmersiveMode, useReaderKeys, useVolumeKeys } from './use-reader-page';

export function ComicReader({ book }: { book: LibraryBook }) {
  const { phase, hudVisible, setHudVisible, handleKey, openComic } = useComicStore();
  const { problem, fileProblem } = useComicStore();
  const { bookmarkPage, returnFromJump, step } = useComicStore.getState();
  const visible = useComicStore((state) => state.visible);
  const isBookmarked = useAnnotationStore(
    (state) => findPageBookmark(state.bookmarks, visible) !== undefined,
  );
  const panel = useUiStore((state) => state.panel);
  const openPanel = useUiStore((state) => state.openPanel);
  const clearReturnSpots = useUiStore((state) => state.clearReturnSpots);
  const failed = phase === 'unreadable';
  const isReading = !hudVisible && !failed && (!panel || isFloating(panel));
  useImmersiveMode(panel?.kind === 'lightbox' || isReading);
  useReaderKeys(handleKey);
  useVolumeKeys(phase === 'reading' && (!panel || isFloating(panel)), step);
  useEffect(() => openComic(book), [openComic, book]);

  return (
    <>
      {phase === 'opening' && <OpeningMessage />}
      {phase === 'reading' && (
        <>
          <ComicViewport />
          <ReaderHud
            title={book.title}
            visible={hudVisible}
            onShow={() => setHudVisible(true)}
            onReturn={returnFromJump}
            onStay={clearReturnSpots}
            actions={
              <>
                <IconButton
                  icon={Bookmark}
                  label={isBookmarked ? 'Edit bookmark' : 'Add bookmark'}
                  isFilled={isBookmarked}
                  onClick={() => void bookmarkPage()}
                />
                <IconButton
                  icon={SlidersHorizontal}
                  label="Reading settings"
                  onClick={() => openPanel({ kind: 'reader-settings' })}
                />
                <IconButton
                  icon={List}
                  label="Bookmarks"
                  onClick={() => openPanel({ kind: 'bookmarks' })}
                />
              </>
            }
          >
            <PageScrubber />
          </ReaderHud>
          {panel?.kind === 'reader-settings' && <ComicSettingsSheet book={book} />}
          {panel?.kind === 'bookmarks' && <ComicBookmarksPanel />}
          {panel?.kind === 'bookmark' && <BookmarkLabel key={panel.id} id={panel.id} />}
        </>
      )}
      {failed && <ReaderProblem kind={fileProblem ?? 'unreadable'} detail={problem} />}
    </>
  );
}

function PageScrubber() {
  const visible = useComicStore((state) => state.visible);
  const pageCount = useComicStore((state) => state.sizes.length);
  const jumpToPage = useComicStore((state) => state.jumpToPage);
  const mode = useComicMode();
  const onSeek = useCallback((page: number) => jumpToPage(page - 1), [jumpToPage]);

  return (
    <Scrubber
      label="Page"
      min={1}
      max={pageCount}
      step={1}
      value={visible.first + 1}
      // The thumb goes the same way as the pages.
      dir={mode === 'manga-rtl' ? 'rtl' : 'ltr'}
      onSeek={onSeek}
      describe={(preview) =>
        preview !== null || visible.first === visible.last
          ? `Page ${preview ?? visible.first + 1} / ${pageCount}`
          : `Pages ${describePages(visible)} / ${pageCount}`
      }
    />
  );
}
