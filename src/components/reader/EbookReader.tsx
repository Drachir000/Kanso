import { ALargeSmall, Bookmark, Search, TableOfContents } from 'lucide-react';
import { IconButton } from '@/components/common/IconButton';
import { BookPanel, bookPanelTab } from '@/components/panels/BookPanel';
import { DictSheet } from '@/components/panels/DictSheet';
import { LookupPanel, lookupPanelTab } from '@/components/panels/LookupPanel';
import { TranslateSheet } from '@/components/panels/TranslateSheet';
import { formatPercent } from '@/core/reading-progress';
import { useReaderStore } from '@/store/reader-store';
import { isFloating, useUiStore } from '@/store/ui-store';
import { BookmarkLabel } from './BookmarkLabel';
import { EpubViewport } from './EpubViewport';
import { FooterClock } from './FooterClock';
import { HighlightEditor } from './HighlightEditor';
import { KanjiHint } from './KanjiHint';
import { KanjiHintChip, KanjiHintToggle } from './KanjiHintToggle';
import { ReaderHud, Scrubber } from './ReaderHud';
import { OpeningMessage, ReaderProblem } from './ReaderMessages';
import { SelectionMenu } from './SelectionMenu';
import { SettingsSheet } from './SettingsSheet';
import {
  useImmersiveMode,
  useOwnSelectionMenu,
  useReaderKeys,
  useVolumeKeys,
} from './use-reader-page';

const turnPage = (step: 'forward' | 'back') => {
  const { stepForward, stepBack } = useReaderStore.getState();
  if (step === 'forward') stepForward();
  else stepBack();
};

export function EbookReader({ bookId }: { bookId: string }) {
  const { phase, problem, fileProblem, book, position, pageBookmarkId, hudVisible } =
    useReaderStore();
  const { setHudVisible, handleKey, seek, bookmarkPage, returnFromJump, stayHere, lookUp } =
    useReaderStore.getState();
  const panel = useUiStore((state) => state.panel);
  const openPanel = useUiStore((state) => state.openPanel);
  const failed = phase === 'missing' || phase === 'unreadable';
  const tab = bookPanelTab(panel);
  const lookupTab = lookupPanelTab(panel);
  const isReading = !hudVisible && !failed && (!panel || isFloating(panel));
  useImmersiveMode(panel?.kind === 'lightbox' || isReading);
  useReaderKeys(handleKey);
  useOwnSelectionMenu();
  useVolumeKeys(phase === 'reading' && (!panel || isFloating(panel)), turnPage);

  return (
    <>
      <EpubViewport bookId={bookId} />
      {phase === 'opening' && <OpeningMessage />}
      {phase === 'reading' && (
        <>
          <footer className="pointer-events-none absolute inset-x-0 bottom-0 grid h-[max(env(safe-area-inset-bottom),3rem)] place-items-center pb-footer text-xs text-muted tabular-nums">
            {position && (
              <p>
                {formatPercent(position.percent)}
                <FooterClock />
              </p>
            )}
          </footer>
          {!hudVisible && <KanjiHintChip />}
          <ReaderHud
            title={book?.title}
            visible={hudVisible}
            onShow={() => setHudVisible(true)}
            onReturn={() => void returnFromJump()}
            onStay={stayHere}
            actions={
              <>
                <IconButton icon={Search} label="Search" onClick={() => lookUp('search')} />
                <IconButton
                  icon={Bookmark}
                  label={pageBookmarkId ? 'Edit bookmark' : 'Add bookmark'}
                  isFilled={pageBookmarkId !== null}
                  onClick={() => void bookmarkPage()}
                />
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
            <KanjiHintToggle />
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
          {book && tab && <BookPanel book={book} tab={tab} />}
          {lookupTab && <LookupPanel tab={lookupTab} />}
          {panel?.kind === 'reader-settings' && <SettingsSheet />}
          {panel?.kind === 'dictionary' && <DictSheet />}
          {panel?.kind === 'translation' && <TranslateSheet />}
          {panel?.kind === 'selection' && <SelectionMenu />}
          {panel?.kind === 'highlight' && <HighlightEditor key={panel.id} {...panel} />}
          {panel?.kind === 'bookmark' && <BookmarkLabel key={panel.id} id={panel.id} />}
          {panel?.kind === 'kanji-hint' && <KanjiHint />}
        </>
      )}
      {failed && (
        <ReaderProblem
          kind={phase === 'missing' ? 'unknown-book' : (fileProblem ?? 'unreadable')}
          detail={problem}
        />
      )}
    </>
  );
}
