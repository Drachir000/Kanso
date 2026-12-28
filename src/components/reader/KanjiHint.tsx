import { FloatingBox } from '@/components/common/FloatingBox';
import { MINCHO } from '@/core/fonts';
import { useHintStore } from '@/store/hint-store';

/** Close enough to look like the small print above kanji in a book. */
const GAP_PX = 6;

/** How a single word is read: above it, or on its right in vertical text. */
export function KanjiHint() {
  const shown = useHintStore((state) => state.shown);
  if (!shown) return null;
  const { place, state } = shown;

  return (
    <FloatingBox
      // Otherwise the reading would appear in the place of the message before it moves.
      key={state}
      anchor={place.box}
      role="dialog"
      label="Reading"
      placement={{ prefer: place.isVertical ? 'right' : 'above', gap: GAP_PX }}
      // With the dictionary in memory, there is nothing to wait for.
      isDelayed={state === 'loading'}
    >
      {state === 'found' ? (
        <p
          lang="ja"
          role="status"
          // Some of the fonts that a browser picks by itself do not know how to run vertically.
          style={{ fontFamily: MINCHO }}
          className={`text-xl leading-tight ${
            place.isVertical ? 'px-1.5 py-3 [writing-mode:vertical-rl]' : 'px-3 py-1.5'
          }`}
        >
          {shown.parts.map(({ text, reading }, index) =>
            reading === null ? (
              // Written in kana already. Only shows where the reading belongs.
              <span key={index} className="text-muted">
                {text}
              </span>
            ) : (
              <span key={index}>{reading}</span>
            ),
          )}
        </p>
      ) : (
        <p role="status" className="px-3 py-1.5 text-sm text-muted">
          {state === 'loading' ? 'Loading readings…' : 'No reading found'}
        </p>
      )}
    </FloatingBox>
  );
}
