import { Search, X } from 'lucide-react';
import { useRef } from 'react';

/**
 * Whatever is typed counts at once. An empty field gets the focus when its dialog opens, unless
 * something before it asks for that.
 */
export function SearchField(props: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { label, placeholder, value, onChange } = props;
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      <Search aria-hidden size={18} className="absolute top-3.5 left-3 text-muted" />
      <input
        ref={(element) => {
          input.current = element;
          // The dialog looks for this attribute when it opens, which React does not set.
          if (value === '') element?.setAttribute('autofocus', '');
        }}
        type="text"
        role="searchbox"
        aria-label={label}
        placeholder={placeholder}
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // Puts the keyboard of a phone away. The search runs without it.
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) input.current?.blur();
        }}
        className="h-11 w-full rounded-lg border border-line bg-surface px-10 text-base placeholder:text-muted"
      />
      {value !== '' && (
        <button
          type="button"
          aria-label="Clear"
          title="Clear"
          onClick={() => {
            onChange('');
            input.current?.focus();
          }}
          className="absolute top-0 right-0 grid size-11 cursor-pointer place-items-center text-muted"
        >
          <X aria-hidden size={18} />
        </button>
      )}
    </div>
  );
}
