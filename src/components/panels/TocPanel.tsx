import { useEffect, useRef } from 'react';
import { Modal } from '@/components/common/Modal';
import type { TocItem } from '@/engines/epub/foliate-wrapper';
import { useReaderStore } from '@/store/reader-store';
import { useUiStore } from '@/store/ui-store';

/** Table of contents as a drawer. Opens at the current chapter. */
export function TocPanel() {
  const toc = useReaderStore((state) => state.toc);
  const currentId = useReaderStore((state) => state.position?.tocItemId ?? null);
  const jumpTo = useReaderStore((state) => state.jumpTo);
  const setHudVisible = useReaderStore((state) => state.setHudVisible);
  const closePanel = useUiStore((state) => state.closePanel);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
  }, []);

  return (
    <Modal label="Table of contents" placement="right" onClose={closePanel}>
      <nav ref={nav} className="h-full overflow-y-auto overscroll-contain pt-safe-6 pb-safe-6">
        <h2 className="mb-3 px-6 font-serif text-xl">Contents</h2>
        {toc.length > 0 ? (
          <TocList
            items={toc}
            depth={0}
            currentId={currentId}
            onSelect={(href) => {
              closePanel();
              setHudVisible(false);
              void jumpTo(href);
            }}
          />
        ) : (
          <p className="px-6 text-muted">This book has no table of contents.</p>
        )}
      </nav>
    </Modal>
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
