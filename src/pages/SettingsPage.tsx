import { ArrowLeft } from 'lucide-react';
import { IconButton } from '@/components/common/IconButton';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { THEME_IDS, type ThemeId } from '@/core/types';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';

const THEME_NAMES: Readonly<Record<ThemeId, string>> = {
  paper: 'Paper Light',
  sepia: 'Warm Sepia',
  dark: 'Dark Gray',
  oled: 'OLED Black',
};

export function SettingsPage({ savesData }: { savesData: boolean }) {
  const goBack = useUiStore((state) => state.goBack);

  return (
    <SafeAreaFrame
      header={
        <>
          <IconButton icon={ArrowLeft} label="Back" onClick={goBack} />
          <h1 className="font-serif text-2xl">Settings</h1>
        </>
      }
    >
      <ThemePicker />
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

function ThemePicker() {
  const { theme, change, unsaved } = useSettingsStore();

  return (
    <fieldset className="mt-4">
      <legend className="font-medium">Theme</legend>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {THEME_IDS.map((id) => (
          <label key={id} className="cursor-pointer">
            <input
              type="radio"
              name="theme"
              value={id}
              checked={theme === id}
              onChange={() => void change('theme', id)}
              className="peer sr-only"
            />
            <span
              data-theme={id}
              aria-hidden
              className="block rounded-lg border border-line bg-bg p-4 text-ink outline-offset-2 outline-accent peer-checked:outline-2 peer-focus-visible:outline-4"
            >
              <span className="block font-serif text-2xl">Aa</span>
              <span className="mt-3 block h-1 w-full rounded-full bg-muted opacity-50" />
              <span className="mt-1.5 block h-1 w-2/3 rounded-full bg-muted opacity-50" />
            </span>
            <span className="mt-2 block text-sm">{THEME_NAMES[id]}</span>
          </label>
        ))}
      </div>
      {unsaved === 'theme' && (
        <p role="alert" className="mt-3 text-sm text-accent">
          Couldn’t save the theme. Try again.
        </p>
      )}
    </fieldset>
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
