import { Sun } from 'lucide-react';
import { formatPercent } from '@/core/reading-progress';
import { useBrightnessStore } from '@/store/brightness-store';

/**
 * What can be seen of the brightness gesture: how bright the page is while a finger changes it, and
 * in a browser the shade that makes it darker. The gesture itself is no element, because that
 * would be in the way of links and text. See `engines/edge-drag.ts`.
 *
 * Belongs to the page with the book, so it never covers the full-screen image viewer.
 */
export function BrightnessGesture() {
  const { level, isAdjusting } = useBrightnessStore();
  if (level === null) return null;
  return (
    <>
      <div
        aria-hidden
        data-screen-shade
        // Only `web-native.ts` sets this. Android changes the screen itself.
        style={{ opacity: 'var(--screen-dim, 0)' }}
        className="pointer-events-none absolute inset-0 z-40 bg-black"
      />
      {isAdjusting && (
        <div className="pointer-events-none absolute inset-x-0 top-1/5 z-40 flex justify-center px-safe-4">
          <div
            role="meter"
            aria-label="Brightness"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.floor(level * 100)}
            className="flex h-10 animate-[fade-in_150ms_both] items-center gap-2 rounded-full bg-ink/80 px-4 text-sm text-bg tabular-nums backdrop-blur-md"
          >
            <Sun aria-hidden size={16} />
            {formatPercent(level * 100)}
          </div>
        </div>
      )}
    </>
  );
}
