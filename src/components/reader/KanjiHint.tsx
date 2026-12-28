import { BookA } from 'lucide-react';
import { FloatingBox } from '@/components/common/FloatingBox';
import { MINCHO } from '@/core/fonts';
import { useDictionaryStore } from '@/store/dictionary-store';
import { useHintStore } from '@/store/hint-store';

/** Close enough to look like the small print above kanji in a book. */
const GAP_PX = 6;

/** How a single word is read: above it, or on its right in vertical text. */
export function KanjiHint() {
  const shown = useHintStore((state) => state.shown);
  const ask = useDictionaryStore((state) => state.ask);
  if (!shown) return null;
  const { place, state, word } = shown;
  const text = word.sentence.slice(word.offsetInSentence, word.endInSentence);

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
      <div
        // The reading stays right next to the word and in line with it, and the button is behind it.
        className={`flex items-center ${place.isVertical ? 'flex-row' : 'flex-col-reverse'}`}
      >
        {state === 'found' ? (
          <p
            lang="ja"
            role="status"
            // Some of the fonts that a browser picks by itself do not know how to run vertically.
            style={{ fontFamily: MINCHO }}
            className={`text-xl leading-tight ${
              place.isVertical ? 'py-3 pl-1.5 [writing-mode:vertical-rl]' : 'px-3 pb-1.5'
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
          <p
            role="status"
            className={`px-3 text-sm text-muted ${state === 'loading' ? 'py-1.5' : 'pb-1.5'}`}
          >
            {state === 'loading' ? 'Loading readings…' : 'No reading found'}
          </p>
        )}
        {state !== 'loading' && (
          <button
            type="button"
            aria-label="Dictionary"
            title="Dictionary"
            onClick={() => ask(text, word)}
            className="grid size-11 shrink-0 cursor-pointer place-items-center text-muted hover:text-ink"
          >
            <BookA aria-hidden size={18} strokeWidth={1.75} />
          </button>
        )}
      </div>
    </FloatingBox>
  );
}
