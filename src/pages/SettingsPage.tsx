import { ArrowLeft } from 'lucide-react';
import { IconButton } from '@/components/common/IconButton';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { ThemePicker } from '@/components/common/ThemePicker';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';

export function SettingsPage({ savesData }: { savesData: boolean }) {
  const goBack = useUiStore((state) => state.goBack);
  const unsaved = useSettingsStore((state) => state.unsaved);

  return (
    <SafeAreaFrame
      header={
        <>
          <IconButton icon={ArrowLeft} label="Back" onClick={goBack} />
          <h1 className="font-serif text-2xl">Settings</h1>
        </>
      }
    >
      <div className="mt-4 max-w-xl">
        <ThemePicker />
        {(unsaved === 'theme' || unsaved === 'customTheme') && (
          <p role="alert" className="mt-3 text-sm text-accent">
            Couldn’t save the theme. Try again.
          </p>
        )}
      </div>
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

function AboutRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-3">
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
