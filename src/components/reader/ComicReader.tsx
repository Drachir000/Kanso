import { SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect } from 'react';
import { IconButton } from '@/components/common/IconButton';
import type { LibraryBook } from '@/services/library-service';
import { useComicMode, useComicStore } from '@/store/comic-store';
import { useUiStore } from '@/store/ui-store';
import { ComicViewport } from './ComicViewport';
import { describePages } from './page-label';
import { ReaderHud, Scrubber } from './ReaderHud';
import { OpeningMessage, ReaderProblem } from './ReaderMessages';
import { ComicSettingsSheet } from './SettingsSheet';
import { useImmersiveMode, useReaderKeys } from './use-reader-page';

export function ComicReader({ book }: { book: LibraryBook }) {
  const { phase, problem, hudVisible, setHudVisible, handleKey, openComic } = useComicStore();
  const panel = useUiStore((state) => state.panel?.kind);
  const openPanel = useUiStore((state) => state.openPanel);
  const failed = phase === 'unreadable';
  useImmersiveMode(panel === 'lightbox' || (!hudVisible && !panel && !failed));
  useReaderKeys(handleKey);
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
            actions={
              <IconButton
                icon={SlidersHorizontal}
                label="Reading settings"
                onClick={() => openPanel({ kind: 'reader-settings' })}
              />
            }
          >
            <PageScrubber />
          </ReaderHud>
          {panel === 'reader-settings' && <ComicSettingsSheet book={book} />}
        </>
      )}
      {failed && <ReaderProblem missing={false} problem={problem} />}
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
