import { ArrowLeft, X } from 'lucide-react';
import { useUiStore } from '@/store/ui-store';

/**
 * Leads back to where the reader was before a jump. While reading, it is in the line below the
 * text. `ReaderHud` lifts it above its bar.
 */
export function PeekReturnPill(props: { isLifted: boolean; onReturn: () => void }) {
  const spot = useUiStore((state) => state.returnStack.at(-1));
  const clearReturnSpots = useUiStore((state) => state.clearReturnSpots);
  if (!spot) return null;

  return (
    <div
      className={`pointer-events-none absolute inset-x-0 flex justify-center px-safe-4 ${
        props.isLifted ? 'bottom-full mb-3' : 'bottom-0 pb-safe-2'
      }`}
    >
      <div className="pointer-events-auto flex h-10 max-w-full animate-[fade-in_150ms_both] items-center rounded-full border border-line bg-bg/90 text-sm shadow-md backdrop-blur-md">
        <button
          type="button"
          onClick={props.onReturn}
          className="flex h-full min-w-0 cursor-pointer items-center gap-2 rounded-l-full pr-2 pl-3.5"
        >
          <ArrowLeft aria-hidden size={16} className="shrink-0" />
          <span className="truncate">Return to {spot.label}</span>
        </button>
        <button
          type="button"
          aria-label="Stay here"
          title="Stay here"
          onClick={clearReturnSpots}
          className="grid h-full w-11 shrink-0 cursor-pointer place-items-center rounded-r-full text-muted"
        >
          <X aria-hidden size={16} />
        </button>
      </div>
    </div>
  );
}
