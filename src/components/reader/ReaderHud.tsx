import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { useUiStore } from '@/store/ui-store';
import { PeekReturnPill } from './PeekReturnPill';

const BAR =
  'border-line bg-bg/85 backdrop-blur-md transition-[opacity,visibility] duration-150 motion-reduce:transition-none px-safe-4';

/** Controls on top of the page. They cover it instead of moving or shrinking it. */
export function ReaderHud(props: {
  title: string | undefined;
  visible: boolean;
  onShow: () => void;
  /** Leads back to where the reader was before a jump. */
  onReturn: () => void;
  /** Forgets that place. */
  onStay: () => void;
  /** Buttons on the right of the title. */
  actions: ReactNode;
  /** What is in the bar at the bottom. */
  children: ReactNode;
}) {
  const goBack = useUiStore((state) => state.goBack);
  // The settings change the page, so nothing else may cover it.
  const isChangingPage = useUiStore((state) => state.panel?.kind === 'reader-settings');
  const isShown = props.visible && !isChangingPage;
  const shown = isShown ? 'visible opacity-100' : 'invisible opacity-0';

  return (
    <>
      {/* Taps show the controls. This is the way in for keyboards and screen readers. */}
      {!props.visible && (
        <button
          type="button"
          onClick={props.onShow}
          className="sr-only top-4 left-4 rounded-lg bg-ink px-5 py-3 text-bg focus-visible:not-sr-only focus-visible:absolute"
        >
          Show controls
        </button>
      )}
      <header className={`${BAR} absolute inset-x-0 top-0 border-b pt-safe-2 ${shown}`}>
        <div className="mx-auto -my-px flex h-14 max-w-3xl items-center gap-1">
          <span className="-ml-3">
            <IconButton icon={ArrowLeft} label="Back to library" onClick={goBack} />
          </span>
          <h1 className="grow truncate text-center font-serif text-lg">{props.title}</h1>
          <span className="-mr-3 flex">{props.actions}</span>
        </div>
      </header>
      <div className="pointer-events-none absolute inset-x-0 bottom-0">
        <div className={`${BAR} pointer-events-auto border-t pt-3 pb-safe-4 ${shown}`}>
          <div className="mx-auto max-w-3xl">{props.children}</div>
        </div>
        <PeekReturnPill isLifted={isShown} onReturn={props.onReturn} onStay={props.onStay} />
      </div>
    </>
  );
}

/** Previews the target while dragging and jumps on release. */
export function Scrubber(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  /** `rtl` if reading starts on the right. */
  dir?: 'ltr' | 'rtl';
  /** The preview stays until this is done. */
  onSeek: (value: number) => void | Promise<void>;
  /** Names a position. The preview is null while the slider is not being moved. */
  describe: (preview: number | null) => string;
  /** Stands next to the position. */
  caption?: string;
}) {
  const { min, max, step, dir, onSeek, describe } = props;
  const [preview, setPreview] = useState<number | null>(null);
  const slider = useRef<HTMLInputElement>(null);

  // React's `onChange` fires for every movement. Only the native event means "released".
  useEffect(() => {
    const element = slider.current;
    if (!element) return;
    const onRelease = () =>
      void Promise.resolve(onSeek(element.valueAsNumber)).then(() => setPreview(null));
    element.addEventListener('change', onRelease);
    return () => element.removeEventListener('change', onRelease);
  }, [onSeek]);

  const text = describe(preview);
  return (
    <>
      <p className="flex justify-between gap-4 text-sm">
        <span className="truncate text-muted">{props.caption}</span>
        <span className="tabular-nums">{text}</span>
      </p>
      <input
        ref={slider}
        type="range"
        dir={dir}
        min={min}
        max={max}
        step={step}
        value={preview ?? props.value}
        onChange={(event) => setPreview(event.target.valueAsNumber)}
        aria-label={props.label}
        aria-valuetext={text}
        className="h-11 w-full cursor-pointer accent-accent"
      />
    </>
  );
}
