import { useState } from 'react';
import { normalizeHex } from '@/core/color';

/** A colour, picked from the system's palette or typed as a hex code. */
export function ColorField(props: {
  label: string;
  /** As `#rrggbb`. */
  value: string;
  onChange: (value: string) => void;
}) {
  const { label, value, onChange } = props;
  /** What the reader is typing. It only counts once it is a complete colour. */
  const [draft, setDraft] = useState<string | null>(null);
  const isInvalid = draft !== null && normalizeHex(draft) === null;

  return (
    <div className="flex items-center gap-3">
      <span className="grow text-sm">{label}</span>
      <input
        type="text"
        aria-label={`${label} hex code`}
        aria-invalid={isInvalid}
        value={draft ?? value}
        maxLength={7}
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        onChange={(event) => {
          setDraft(event.target.value);
          const color = normalizeHex(event.target.value);
          if (color) onChange(color);
        }}
        onBlur={() => setDraft(null)}
        className="h-11 w-26 rounded-lg border border-line bg-surface px-3 font-mono text-base aria-invalid:border-accent aria-invalid:text-accent"
      />
      <input
        type="color"
        aria-label={label}
        value={value}
        onChange={(event) => {
          setDraft(null);
          onChange(event.target.value);
        }}
        className="size-11 shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-1"
      />
    </div>
  );
}
