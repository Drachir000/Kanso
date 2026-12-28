import { ChevronDown } from 'lucide-react';

/** One of many options, in a row with others. The label is only for screen readers. */
export function Select<T extends string>(props: {
  label: string;
  options: Readonly<Record<T, string>>;
  value: T;
  onChange: (value: T) => void;
  prefix?: string;
}) {
  return (
    <div className="relative">
      <select
        aria-label={props.label}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value as T)}
        className="h-11 w-full cursor-pointer appearance-none truncate rounded-lg border border-line bg-surface pr-9 pl-3 text-sm text-ink"
      >
        {(Object.entries(props.options) as [T, string][]).map(([value, label]) => (
          <option key={value} value={value}>
            {`${props.prefix ?? ''}${props.prefix ? label.toLowerCase() : label}`}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden
        size={16}
        strokeWidth={1.75}
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted"
      />
    </div>
  );
}
