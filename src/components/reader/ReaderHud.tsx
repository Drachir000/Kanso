import { ALargeSmall, ArrowLeft, TableOfContents } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { clampPercent, formatPercent } from '@/core/reading-progress';
import { useReaderStore } from '@/store/reader-store';
import { useUiStore } from '@/store/ui-store';

const BAR =
  'absolute inset-x-0 border-line bg-bg/85 backdrop-blur-md transition-[opacity,visibility] duration-150 motion-reduce:transition-none px-safe-4';

/** Controls on top of the page. They cover text instead of pushing it to another page. */
export function ReaderHud() {
  const { book, position, hudVisible } = useReaderStore();
  const goBack = useUiStore((state) => state.goBack);
  const openPanel = useUiStore((state) => state.openPanel);
  // The settings change the page, so nothing else may cover it.
  const isChangingPage = useUiStore((state) => state.panel?.kind === 'reader-settings');
  const shown = hudVisible && !isChangingPage ? 'visible opacity-100' : 'invisible opacity-0';

  return (
    <>
      <header className={`${BAR} top-0 border-b pt-safe-2 ${shown}`}>
        <div className="mx-auto -my-px flex h-14 max-w-3xl items-center gap-1">
          <span className="-ml-3">
            <IconButton icon={ArrowLeft} label="Back to library" onClick={goBack} />
          </span>
          <h1 className="grow truncate text-center font-serif text-lg">{book?.title}</h1>
          <span className="-mr-3 flex">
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
          </span>
        </div>
      </header>
      <div className={`${BAR} bottom-0 border-t pt-3 pb-safe-4 ${shown}`}>
        <div className="mx-auto max-w-3xl">
          {position && (
            <Scrubber chapterTitle={position.chapterTitle} fraction={position.fraction} />
          )}
        </div>
      </div>
    </>
  );
}

/** Previews the target while dragging and jumps on release. */
function Scrubber({ chapterTitle, fraction }: { chapterTitle: string; fraction: number }) {
  const seek = useReaderStore((state) => state.seek);
  const [preview, setPreview] = useState<number | null>(null);
  const slider = useRef<HTMLInputElement>(null);
  const shown = preview ?? fraction;

  // React's `onChange` fires for every movement. Only the native event means "released".
  useEffect(() => {
    const element = slider.current;
    if (!element) return;
    const onRelease = () => void seek(element.valueAsNumber).then(() => setPreview(null));
    element.addEventListener('change', onRelease);
    return () => element.removeEventListener('change', onRelease);
  }, [seek]);

  const percent = formatPercent(clampPercent(shown * 100));
  return (
    <>
      <p className="flex justify-between gap-4 text-sm">
        <span className="truncate text-muted">{chapterTitle}</span>
        <span className="tabular-nums">{percent}</span>
      </p>
      <input
        ref={slider}
        type="range"
        min={0}
        max={1}
        step={0.001}
        value={shown}
        onChange={(event) => setPreview(event.target.valueAsNumber)}
        aria-label="Position in the book"
        aria-valuetext={percent}
        className="h-11 w-full cursor-pointer accent-accent"
      />
    </>
  );
}
