import { Check } from 'lucide-react';
import {
  HIGHLIGHT_COLOR_NAMES,
  HIGHLIGHT_COLORS,
  type HighlightColor,
} from '@/core/highlight-colors';

/** The strong version of a highlight colour in the current theme. */
export const accentOf = (color: HighlightColor): string => `var(--kanso-highlight-${color}-accent)`;

/** One button for each highlight colour. */
export function ColorSwatches(props: {
  /** The current colour, if there is one. */
  value: HighlightColor | undefined;
  onSelect: (color: HighlightColor) => void;
}) {
  return (
    <div role="group" aria-label="Highlight colour" className="flex">
      {HIGHLIGHT_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          aria-label={HIGHLIGHT_COLOR_NAMES[color]}
          title={HIGHLIGHT_COLOR_NAMES[color]}
          aria-pressed={props.value === color}
          onClick={() => props.onSelect(color)}
          className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-surface"
        >
          <span
            style={{ backgroundColor: accentOf(color) }}
            className="grid size-7 place-items-center rounded-full text-bg"
          >
            {props.value === color && <Check aria-hidden size={18} strokeWidth={3} />}
          </span>
        </button>
      ))}
    </div>
  );
}
