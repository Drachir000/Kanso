import { useEffect } from 'react';
import { MessageScreen } from '@/components/common/MessageScreen';
import { TocPanel } from '@/components/panels/TocPanel';
import { ComicDetails } from '@/components/reader/ComicDetails';
import { EpubViewport } from '@/components/reader/EpubViewport';
import { ReaderHud } from '@/components/reader/ReaderHud';
import { SettingsSheet } from '@/components/reader/SettingsSheet';
import { formatPercent } from '@/core/reading-progress';
import { setImmersiveReading } from '@/services/system-service';
import { useReaderStore } from '@/store/reader-store';
import { useUiStore } from '@/store/ui-store';

export function ReaderPage({ bookId }: { bookId: string }) {
  const { phase, book, position, hudVisible, setHudVisible, handleKey } = useReaderStore();
  const panel = useUiStore((state) => state.panel?.kind);
  const failed = phase === 'missing' || phase === 'unreadable';
  const showsPages = !failed && phase !== 'comic';
  useImmersiveMode(panel === 'lightbox' || (!hudVisible && !panel && showsPages));

  useEffect(() => {
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [handleKey]);

  return (
    <div className="fixed inset-0 overflow-hidden bg-bg text-ink">
      <EpubViewport bookId={bookId} />
      {phase === 'opening' && (
        <p
          role="status"
          className="absolute inset-0 grid animate-[fade-in_200ms_600ms_both] place-items-center text-muted"
        >
          Opening the book…
        </p>
      )}
      {phase === 'reading' && (
        <>
          <footer className="pointer-events-none absolute inset-x-0 bottom-0 grid h-[max(env(safe-area-inset-bottom),3rem)] place-items-center text-xs text-muted tabular-nums">
            {position && formatPercent(position.percent)}
          </footer>
          {/* Taps show the controls. This is the way in for keyboards and screen readers. */}
          {!hudVisible && (
            <button
              type="button"
              onClick={() => setHudVisible(true)}
              className="sr-only top-4 left-4 rounded-lg bg-ink px-5 py-3 text-bg focus-visible:not-sr-only focus-visible:absolute"
            >
              Show controls
            </button>
          )}
          <ReaderHud />
          {panel === 'toc' && <TocPanel />}
          {panel === 'reader-settings' && <SettingsSheet />}
        </>
      )}
      {phase === 'comic' && book && (
        <div className="absolute inset-0 overflow-y-auto">
          <ComicDetails book={book} />
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 overflow-y-auto">
          <ReaderProblem missing={phase === 'missing'} />
        </div>
      )}
    </div>
  );
}

function ReaderProblem({ missing }: { missing: boolean }) {
  const goBack = useUiStore((state) => state.goBack);
  const problem = useReaderStore((state) => state.problem);
  return (
    <MessageScreen
      title={missing ? 'This book isn’t in your library' : 'This book can’t be opened'}
      action={{ label: 'Back to library', onClick: goBack }}
      {...(problem !== null && { detail: problem })}
    >
      {missing
        ? 'It may have been removed. You can import it again from the library.'
        : 'Its file may be damaged. Your place in the book is kept.'}
    </MessageScreen>
  );
}

/** Hides Android's system bars while reading and brings them back with the controls. */
function useImmersiveMode(enabled: boolean): void {
  useEffect(() => {
    const report = (error: unknown) => console.error('Could not change the system bars', error);
    setImmersiveReading(enabled).catch(report);
  }, [enabled]);

  useEffect(
    () => () => {
      setImmersiveReading(false).catch((error: unknown) =>
        console.error('Could not restore the system bars', error),
      );
    },
    [],
  );
}
