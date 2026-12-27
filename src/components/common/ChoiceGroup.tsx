import { useId } from 'react';

/** Two to five options side by side, of which exactly one is active. The first of five stands alone. */
export function ChoiceGroup<T extends string>(props: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Explains the current state. */
  hint?: string | undefined;
  disabled?: boolean;
}) {
  const id = useId();
  const { length } = props.options;
  const columns =
    length === 3
      ? 'grid-cols-3'
      : `grid-cols-2 ${length === 5 ? '[&>:first-child]:col-span-2' : ''}`;

  return (
    <fieldset
      disabled={props.disabled}
      aria-describedby={props.hint && `${id}-hint`}
      className="disabled:opacity-60"
    >
      <legend className="text-sm font-medium">{props.label}</legend>
      <div className={`mt-2 grid gap-1 rounded-xl bg-surface p-1 ${columns}`}>
        {props.options.map(({ value, label }) => (
          <label key={value} className="cursor-pointer has-disabled:cursor-default">
            <input
              type="radio"
              name={id}
              value={value}
              checked={props.value === value}
              onChange={() => props.onChange(value)}
              className="peer sr-only"
            />
            <span className="grid min-h-11 place-items-center rounded-lg px-2 text-center text-sm leading-tight text-muted outline-offset-0 outline-accent peer-checked:bg-ink peer-checked:text-bg peer-focus-visible:outline-3">
              {label}
            </span>
          </label>
        ))}
      </div>
      {props.hint && (
        <p id={`${id}-hint`} className="mt-2 text-xs text-muted">
          {props.hint}
        </p>
      )}
    </fieldset>
  );
}
