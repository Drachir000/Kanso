import { useEffect, useRef } from 'react';
import type { TocItem } from '@/engines/epub/foliate-wrapper';
import { useReaderStore } from '@/store/reader-store';

/** The chapters of an ebook. Opens at the current one. */
export function TocPanel({ onJump }: { onJump: (href: string) => void }) {
  const toc = useReaderStore((state) => state.toc);
  const currentId = useReaderStore((state) => state.position?.tocItemId ?? null);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
  }, []);

  if (toc.length === 0) {
    return <p className="px-6 py-4 text-muted">This book has no table of contents.</p>;
  }
  return (
    <nav ref={nav} aria-label="Chapters">
      <TocList items={toc} depth={0} currentId={currentId} onSelect={onJump} />
    </nav>
  );
}

function TocList(props: {
  items: readonly TocItem[];
  depth: number;
  currentId: number | null;
  onSelect: (href: string) => void;
}) {
  const indent = { paddingLeft: `${1.5 + Math.min(props.depth, 4)}rem` };
  return (
    <ul>
      {props.items.map(({ id, label, href, children }) => (
        <li key={id}>
          {href === null ? (
            <p style={indent} className="py-3 pr-6 text-sm break-words text-muted">
              {label}
            </p>
          ) : (
            <button
              type="button"
              style={indent}
              aria-current={id === props.currentId ? 'location' : undefined}
              onClick={() => props.onSelect(href)}
              className="block min-h-12 w-full cursor-pointer py-3 pr-6 text-left break-words -outline-offset-2 hover:bg-surface aria-[current]:bg-surface aria-[current]:font-medium aria-[current]:text-accent"
            >
              {label}
            </button>
          )}
          {children.length > 0 && <TocList {...props} items={children} depth={props.depth + 1} />}
        </li>
      ))}
    </ul>
  );
}
