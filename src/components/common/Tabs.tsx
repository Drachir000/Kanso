import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

/** Shows one of several panels. Arrow keys switch between them, as usual for tabs. */
export function Tabs<T extends string>(props: {
  label: string;
  tabs: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** For lists that reach from edge to edge. */
  isFlush?: boolean;
  /** The tabs are a part of the page and scroll with it. Otherwise the panel scrolls by itself. */
  isPage?: boolean;
  /** The panel that belongs to `value`. */
  children: ReactNode;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const { tabs, value, onChange } = props;

  const onKeyDown = (event: KeyboardEvent) => {
    const current = tabs.findIndex((tab) => tab.value === value);
    const targets: Record<string, number> = {
      ArrowRight: (current + 1) % tabs.length,
      ArrowLeft: (current - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const index = targets[event.key];
    const target = index === undefined ? undefined : tabs[index];
    if (index === undefined || !target) return;
    event.preventDefault();
    onChange(target.value);
    list.current?.querySelectorAll<HTMLElement>('[role=tab]')[index]?.focus();
  };

  return (
    <div className={props.isPage ? 'flex grow flex-col' : 'flex h-full min-h-0 flex-col'}>
      <div
        ref={list}
        role="tablist"
        aria-label={props.label}
        onKeyDown={onKeyDown}
        // The line is a shadow, because a border would be outside of what scrolls on a narrow phone.
        className="flex shrink-0 overflow-x-auto px-1 shadow-[inset_0_-1px_var(--kanso-border)] [scrollbar-width:none] sm:px-2"
      >
        {tabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            id={`${id}-${tab.value}`}
            aria-selected={tab.value === value}
            aria-controls={`${id}-panel`}
            tabIndex={tab.value === value ? 0 : -1}
            onClick={() => onChange(tab.value)}
            className="min-h-12 grow cursor-pointer border-b-2 border-transparent px-1 text-sm whitespace-nowrap text-muted -outline-offset-4 aria-selected:border-accent aria-selected:text-ink"
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        // Starts every panel at its top instead of where the last one was scrolled to.
        key={value}
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-${value}`}
        // `relative` keeps visually hidden inputs beside their labels when this scrolls.
        className={
          props.isPage
            ? 'flex grow flex-col pt-4'
            : `relative min-h-0 grow overflow-y-auto overscroll-contain pb-safe-4 ${props.isFlush ? 'pt-2' : 'px-safe-4 pt-4'}`
        }
      >
        {props.children}
      </div>
    </div>
  );
}
