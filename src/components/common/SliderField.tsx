import { RotateCcw } from 'lucide-react';
import { useId } from 'react';
import type { NumberRange } from '@/core/typography';

/** A number with a slider. Reports every step while the reader drags it. */
export function SliderField(props: {
  label: string;
  range: NumberRange;
  /** Null if the publisher decides. */
  value: number | null;
  /** Where the slider stands while the publisher decides. */
  neutral?: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
  /** Hands the decision back to the publisher. */
  onReset?: () => void;
}) {
  const id = useId();
  const { label, range, value, onReset } = props;
  const text = value === null ? 'Publisher' : props.format(value);

  return (
    <div>
      <div className="flex h-8 items-center gap-1 text-sm">
        <label htmlFor={id} className="grow font-medium">
          {label}
        </label>
        {/* Screen readers get this from the slider. */}
        <span aria-hidden className="text-muted tabular-nums">
          {text}
        </span>
        {onReset && value !== null && (
          <button
            type="button"
            aria-label={`Reset ${label}`}
            title={`Reset ${label}`}
            onClick={onReset}
            className="-my-2 -mr-3 grid size-11 cursor-pointer place-items-center rounded-full hover:bg-surface"
          >
            <RotateCcw aria-hidden size={16} />
          </button>
        )}
      </div>
      <input
        id={id}
        type="range"
        {...range}
        value={value ?? props.neutral ?? range.min}
        onChange={(event) => props.onChange(event.target.valueAsNumber)}
        aria-valuetext={text}
        className={`h-10 w-full cursor-pointer accent-accent ${value === null ? 'opacity-60' : ''}`}
      />
    </div>
  );
}
