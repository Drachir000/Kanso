import { ALargeSmall, TableOfContents } from 'lucide-react';
import { IconButton } from '@/components/common/IconButton';
import { TocPanel } from '@/components/panels/TocPanel';
import { formatPercent } from '@/core/reading-progress';
import { useReaderStore } from '@/store/reader-store';
import { useUiStore } from '@/store/ui-store';
import { EpubViewport } from './EpubViewport';
import { ReaderHud, Scrubber } from './ReaderHud';
import { OpeningMessage, ReaderProblem } from './ReaderMessages';
import { SettingsSheet } from './SettingsSheet';
import { useImmersiveMode, useReaderKeys } from './use-reader-page';

export function EbookReader({ bookId }: { bookId: string }) {
  const { phase, problem, book, position, hudVisible, setHudVisible, handleKey, seek } =
    useReaderStore();
  const panel = useUiStore((state) => state.panel?.kind);
  const openPanel = useUiStore((state) => state.openPanel);
  const failed = phase === 'missing' || phase === 'unreadable';
  useImmersiveMode(panel === 'lightbox' || (!hudVisible && !panel && !failed));
  useReaderKeys(handleKey);

  return (
    <>
      <EpubViewport bookId={bookId} />
      {phase === 'opening' && <OpeningMessage />}
      {phase === 'reading' && (
        <>
          <footer className="pointer-events-none absolute inset-x-0 bottom-0 grid h-[max(env(safe-area-inset-bottom),3rem)] place-items-center text-xs text-muted tabular-nums">
            {position && formatPercent(position.percent)}
          </footer>
          <ReaderHud
            title={book?.title}
            visible={hudVisible}
            onShow={() => setHudVisible(true)}
            actions={
              <>
                <IconButton
                  icon={ALargeSmall}
                  label="Reading settings"
                  onClick={() => openPanel({ kind: 'reader-settings' })}
                />
                <IconButton
                  icon={TableOfContents}
                  label="Table of contents"
                  onClick={() => openPanel({ kind: 'toc' })}
                />
              </>
            }
          >
            {position && (
              <Scrubber
                label="Position in the book"
                min={0}
                max={1}
                step={0.001}
                value={position.fraction}
                onSeek={seek}
                describe={(preview) => formatPercent((preview ?? position.fraction) * 100)}
                caption={position.chapterTitle}
              />
            )}
          </ReaderHud>
          {panel === 'toc' && <TocPanel />}
          {panel === 'reader-settings' && <SettingsSheet />}
        </>
      )}
      {failed && <ReaderProblem missing={phase === 'missing'} problem={problem} />}
    </>
  );
}
