import { useEffect, useState } from 'react';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { StartupError, StartupLoading } from '@/components/common/StartupScreen';
import { LibraryPage } from '@/pages/LibraryPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { describeStartupFailure, startApp, type StartupFailure } from '@/services/app-startup';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';

type Startup =
  | { phase: 'loading' }
  | { phase: 'ready'; savesData: boolean }
  | { phase: 'failed'; failure: StartupFailure };

export function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}

function AppContent() {
  const startup = useStartup();
  const page = useUiStore((state) => state.page);

  if (startup.phase === 'loading') return <StartupLoading />;
  if (startup.phase === 'failed') return <StartupError failure={startup.failure} />;
  return page === 'settings' ? (
    <SettingsPage savesData={startup.savesData} />
  ) : (
    <LibraryPage savesData={startup.savesData} />
  );
}

function useStartup(): Startup {
  const [startup, setStartup] = useState<Startup>({ phase: 'loading' });
  const theme = useSettingsStore((state) => state.theme);

  useEffect(() => {
    startApp().then(
      ({ settings, savesData }) => {
        useSettingsStore.getState().hydrate(settings);
        setStartup({ phase: 'ready', savesData });
      },
      (error: unknown) => {
        console.error('Startup failed', error);
        setStartup({ phase: 'failed', failure: describeStartupFailure(error) });
      },
    );
  }, []);

  // Until the saved theme is known, the stylesheet follows the system preference.
  useEffect(() => {
    if (startup.phase === 'ready') document.documentElement.dataset.theme = theme;
  }, [startup.phase, theme]);

  return startup;
}
