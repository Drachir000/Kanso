import { Tabs } from '@/components/common/Tabs';
import type { JumpTarget } from '@/core/navigation-history';
import { useReaderStore } from '@/store/reader-store';
import { useSearchStore } from '@/store/search-store';
import { useUiStore, type Panel } from '@/store/ui-store';
import { Drawer } from './Drawer';
import { FirstMentionPanel } from './FirstMentionPanel';
import { GlossaryPanel } from './GlossaryPanel';
import { SearchPanel } from './SearchPanel';

const TABS = [
  { value: 'search', label: 'Search' },
  { value: 'first-mention', label: 'First mention' },
  { value: 'glossary', label: 'Glossary' },
] as const;
type Tab = (typeof TABS)[number]['value'];

const TITLES: Readonly<Record<Tab, string>> = {
  search: 'Search',
  'first-mention': 'First mention',
  glossary: 'Series glossary',
};

/** Whether a panel is a part of the drawer, and which one. */
export const lookupPanelTab = (panel: Panel | null): Tab | null =>
  TABS.find(({ value }) => value === panel?.kind)?.value ?? null;

/** Everything about names and terms: where they are, where they came up first, what they mean. */
export function LookupPanel({ tab }: { tab: Tab }) {
  const jumpToBook = useReaderStore((state) => state.jumpToBook);
  const setHudVisible = useReaderStore((state) => state.setHudVisible);
  const seriesId = useSearchStore((state) => state.book?.seriesId ?? null);
  const { closePanel, replacePanel } = useUiStore.getState();

  const jump = (bookId: string, target: JumpTarget) => {
    closePanel();
    setHudVisible(false);
    void jumpToBook(bookId, target);
  };
  return (
    <Drawer title={TITLES[tab]}>
      <Tabs
        label="Look up"
        tabs={TABS}
        value={tab}
        onChange={(kind) => replacePanel({ kind })}
        isFlush
      >
        {tab === 'search' && <SearchPanel onJump={jump} />}
        {tab === 'first-mention' && <FirstMentionPanel onJump={jump} />}
        {tab === 'glossary' && <GlossaryPanel seriesId={seriesId} onJump={jump} />}
      </Tabs>
    </Drawer>
  );
}
