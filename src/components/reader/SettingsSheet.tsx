import { useState, type ReactNode } from 'react';
import { Modal } from '@/components/common/Modal';
import { Tabs } from '@/components/common/Tabs';
import { ThemePicker } from '@/components/common/ThemePicker';
import { ImageDimmingSettings } from '@/components/settings/ImageDimmingSettings';
import { ReadingControls } from '@/components/settings/ReadingControls';
import { textProfileFor } from '@/core/typography';
import type { LibraryBook } from '@/services/library-service';
import { useReaderStore } from '@/store/reader-store';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';
import { ComicLayoutTab } from './settings/ComicLayoutTab';
import { ComicModeTab } from './settings/ComicModeTab';
import { LayoutTab } from './settings/LayoutTab';
import { ReadingModeTab } from './settings/ReadingModeTab';
import { TypographyTab } from './settings/TypographyTab';

const EBOOK_TABS = [
  { value: 'theme', label: 'Theme' },
  { value: 'typography', label: 'Typography' },
  { value: 'layout', label: 'Layout' },
  { value: 'controls', label: 'Controls' },
  { value: 'reading-mode', label: 'Reading Mode' },
] as const;

const COMIC_TABS = [
  { value: 'reading-mode', label: 'Reading Mode' },
  { value: 'layout', label: 'Page Layout' },
  { value: 'theme', label: 'Theme' },
  { value: 'controls', label: 'Controls' },
] as const;

/** All controls for how an ebook looks. The page stays visible and changes along with them. */
export function SettingsSheet() {
  const { book, layout, writingModeUnsaved } = useReaderStore();
  const [tab, setTab] = useState<(typeof EBOOK_TABS)[number]['value']>('theme');
  if (!book || !layout) return null;
  const profile = textProfileFor(layout.chosen);

  return (
    <Sheet tabs={EBOOK_TABS} tab={tab} onChange={setTab} isUnsaved={writingModeUnsaved}>
      {tab === 'theme' && <ThemeTab />}
      {tab === 'typography' && <TypographyTab profile={profile} disabled={layout.fixedPages} />}
      {tab === 'layout' && <LayoutTab profile={profile} disabled={layout.fixedPages} />}
      {tab === 'reading-mode' && <ReadingModeTab book={book} layout={layout} />}
      {tab === 'controls' && <ReadingControls />}
    </Sheet>
  );
}

/** The same for comics, which have no text to change. */
export function ComicSettingsSheet({ book }: { book: LibraryBook }) {
  const [tab, setTab] = useState<(typeof COMIC_TABS)[number]['value']>('reading-mode');
  return (
    <Sheet tabs={COMIC_TABS} tab={tab} onChange={setTab}>
      {tab === 'reading-mode' && <ComicModeTab book={book} />}
      {tab === 'layout' && <ComicLayoutTab />}
      {tab === 'theme' && <ThemeTab />}
      {tab === 'controls' && <ReadingControls />}
    </Sheet>
  );
}

function ThemeTab() {
  return (
    <>
      <ThemePicker />
      <ImageDimmingSettings />
    </>
  );
}

function Sheet<T extends string>(props: {
  tabs: readonly { value: T; label: string }[];
  tab: T;
  onChange: (tab: T) => void;
  /** True if something could not be stored that is no general setting. */
  isUnsaved?: boolean;
  children: ReactNode;
}) {
  const unsaved = useSettingsStore((state) => state.unsaved);
  const closePanel = useUiStore((state) => state.closePanel);
  return (
    <Modal label="Reading settings" placement="sheet" onClose={closePanel}>
      <Tabs label="Reading settings" tabs={props.tabs} value={props.tab} onChange={props.onChange}>
        {(props.isUnsaved || unsaved !== null) && (
          <p role="alert" className="mb-4 text-sm text-accent">
            Couldn’t save this change. Try again.
          </p>
        )}
        {props.children}
      </Tabs>
    </Modal>
  );
}
