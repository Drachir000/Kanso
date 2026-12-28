import { useEffect } from 'react';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { ThemePicker } from '@/components/common/ThemePicker';
import { BackupSettings } from '@/components/settings/BackupSettings';
import { DictionarySettings } from '@/components/settings/DictionarySettings';
import { ImageDimmingSettings } from '@/components/settings/ImageDimmingSettings';
import { ReadingControls } from '@/components/settings/ReadingControls';
import { ReadingStats } from '@/components/settings/ReadingStats';
import { TranslationSettings } from '@/components/settings/TranslationSettings';
import type { AppSettings } from '@/core/types';
import { useSettingsStore } from '@/store/settings-store';
import type { SettingsSection } from '@/store/ui-store';

export function SettingsPage(props: {
  savesData: boolean;
  /** Where to start, for those who come from another page to change something. */
  section?: SettingsSection | undefined;
}) {
  const { savesData, section } = props;
  const unsaved = useSettingsStore((state) => state.unsaved);
  useEffect(() => {
    // Every section has a heading with its name as the id. Focusing it also scrolls there.
    if (section) document.getElementById(section)?.focus();
  }, [section]);

  return (
    <SafeAreaFrame header={<h1 className="font-serif text-2xl">Settings</h1>}>
      <div className="mt-4 max-w-xl">
        <ThemePicker />
        {(unsaved === 'theme' || unsaved === 'customTheme') && (
          <p role="alert" className="mt-3 text-sm text-accent">
            Couldn’t save the theme. Try again.
          </p>
        )}
        <ImageDimmingSettings />
        {unsaved === 'imageDimming' && <NotSaved />}
      </div>
      <section aria-labelledby="controls" className="mt-10 max-w-xl">
        <h2 id="controls" className="mb-4 font-medium">
          Controls
        </h2>
        <ReadingControls />
        {unsaved !== null && CONTROL_SETTINGS.includes(unsaved) && <NotSaved />}
      </section>
      <DictionarySettings />
      <TranslationSettings />
      <ReadingStats />
      <BackupSettings />
      <section aria-labelledby="about-heading" className="mt-10">
        <h2 id="about-heading" className="font-medium">
          About
        </h2>
        <dl className="mt-3 divide-y divide-line border-y border-line">
          <AboutRow label="Version" value={__APP_VERSION__} />
          <AboutRow
            label="Library storage"
            value={savesData ? 'On this device' : 'Not saved in this window'}
          />
        </dl>
      </section>
    </SafeAreaFrame>
  );
}

const CONTROL_SETTINGS: readonly (keyof AppSettings)[] = [
  'tapZones',
  'brightnessGesture',
  'volumeKeys',
  'showFooterClock',
];

const NotSaved = () => (
  <p role="alert" className="mt-3 text-sm text-accent">
    Couldn’t save the change. Try again.
  </p>
);

function AboutRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-3">
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
