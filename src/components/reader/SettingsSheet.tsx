import { useState } from 'react';
import { Modal } from '@/components/common/Modal';
import { Tabs } from '@/components/common/Tabs';
import { ThemePicker } from '@/components/common/ThemePicker';
import { textProfileFor } from '@/core/typography';
import { useReaderStore } from '@/store/reader-store';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';
import { LayoutTab } from './settings/LayoutTab';
import { ReadingModeTab } from './settings/ReadingModeTab';
import { TypographyTab } from './settings/TypographyTab';

const TABS = [
  { value: 'theme', label: 'Theme' },
  { value: 'typography', label: 'Typography' },
  { value: 'layout', label: 'Layout' },
  { value: 'reading-mode', label: 'Reading Mode' },
] as const;

type Tab = (typeof TABS)[number]['value'];

/** All controls for how the open book looks. The page stays visible and changes along with them. */
export function SettingsSheet() {
  const { book, layout, writingModeUnsaved } = useReaderStore();
  const unsaved = useSettingsStore((state) => state.unsaved);
  const closePanel = useUiStore((state) => state.closePanel);
  const [tab, setTab] = useState<Tab>('theme');
  if (!book || !layout) return null;
  const profile = textProfileFor(layout.chosen);

  return (
    <Modal label="Reading settings" placement="sheet" onClose={closePanel}>
      <Tabs label="Reading settings" tabs={TABS} value={tab} onChange={setTab}>
        {(writingModeUnsaved || unsaved !== null) && (
          <p role="alert" className="mb-4 text-sm text-accent">
            Couldn’t save this change. Try again.
          </p>
        )}
        {tab === 'theme' && <ThemePicker />}
        {tab === 'typography' && <TypographyTab profile={profile} disabled={layout.fixedPages} />}
        {tab === 'layout' && <LayoutTab profile={profile} disabled={layout.fixedPages} />}
        {tab === 'reading-mode' && <ReadingModeTab book={book} layout={layout} />}
      </Tabs>
    </Modal>
  );
}
