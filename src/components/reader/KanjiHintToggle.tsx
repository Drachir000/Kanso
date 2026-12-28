import { X } from 'lucide-react';
import { MINCHO } from '@/core/fonts';
import { isLikelyJapanese } from '@/core/japanese-text';
import { useHintStore } from '@/store/hint-store';
import { useReaderStore } from '@/store/reader-store';
import { useUiStore } from '@/store/ui-store';

const KanjiIcon = () => (
  <span lang="ja" aria-hidden style={{ fontFamily: MINCHO }} className="text-base leading-none">
    漢
  </span>
);

/** Turns taps on kanji into questions about their reading. Only offered in Japanese books. */
export function KanjiHintToggle() {
  const { isTapMode, setTapMode } = useHintStore();
  const setHudVisible = useReaderStore((state) => state.setHudVisible);
  const language = useReaderStore((state) => state.book?.language ?? '');
  const isVertical = useReaderStore((state) => state.layout?.shown === 'vertical-rl');
  if (!isTapMode && !isLikelyJapanese(language, isVertical)) return null;

  return (
    <div className="flex justify-center pb-2">
      <button
        type="button"
        aria-pressed={isTapMode}
        onClick={() => {
          setTapMode(!isTapMode);
          // The controls cover the text that the reader wants to tap now.
          if (!isTapMode) setHudVisible(false);
        }}
        className="flex h-11 cursor-pointer items-center gap-2 rounded-full border border-line px-4 text-sm font-medium aria-pressed:border-accent aria-pressed:text-accent"
      >
        <KanjiIcon />
        Kanji Hint Tap
      </button>
    </div>
  );
}

/** Shows that the mode is on, since taps do something else then. Turns it off again. */
export function KanjiHintChip() {
  const { isTapMode, setTapMode } = useHintStore();
  const isShort = useUiStore((state) => state.returnStack.length > 0);
  if (!isTapMode) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex px-safe-2">
      <button
        type="button"
        aria-label="Turn off Kanji Hint Tap"
        title="Turn off Kanji Hint Tap"
        onClick={() => setTapMode(false)}
        className="pointer-events-auto grid h-[max(env(safe-area-inset-bottom),3rem)] cursor-pointer place-items-center px-1"
      >
        <span className="flex h-7 items-center gap-1.5 rounded-full border border-accent px-2.5 text-xs text-accent">
          <KanjiIcon />
          {!isShort && 'Hints'}
          <X aria-hidden size={14} />
        </span>
      </button>
    </div>
  );
}
