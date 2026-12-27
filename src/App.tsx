import { useEffect, useLayoutEffect, useState } from 'react';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { StartupError, StartupLoading } from '@/components/common/StartupScreen';
import { Toast } from '@/components/common/Toast';
import { LibraryPage } from '@/pages/LibraryPage';
import { ReaderPage } from '@/pages/ReaderPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { describeStartupFailure, startApp, type StartupFailure } from '@/services/app-startup';
import { useLibraryStore } from '@/store/library-store';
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

  if (startup.phase === 'loading') return <StartupLoading />;
  if (startup.phase === 'failed') return <StartupError failure={startup.failure} />;
  return (
    <>
      <CurrentPage savesData={startup.savesData} />
      <Toast />
    </>
  );
}

function CurrentPage({ savesData }: { savesData: boolean }) {
  const route = useUiStore((state) => state.route);
  if (route.page === 'reader') return <ReaderPage key={route.bookId} bookId={route.bookId} />;
  if (route.page === 'settings') return <SettingsPage savesData={savesData} />;
  return <LibraryPage savesData={savesData} />;
}

function useStartup(): Startup {
  const [startup, setStartup] = useState<Startup>({ phase: 'loading' });
  const theme = useSettingsStore((state) => state.theme);

  useEffect(() => {
    startApp().then(
      ({ settings, savesData }) => {
        useSettingsStore.getState().hydrate(settings);
        useLibraryStore.getState().hydrate(settings);
        setStartup({ phase: 'ready', savesData });
      },
      (error: unknown) => {
        console.error('Startup failed', error);
        setStartup({ phase: 'failed', failure: describeStartupFailure(error) });
      },
    );
  }, []);

  // Until the saved theme is known, the stylesheet follows the system preference. A layout effect
  // runs before the effects of the pages, and the reader reads the colours in one of those.
  useLayoutEffect(() => {
    if (startup.phase === 'ready') document.documentElement.dataset.theme = theme;
  }, [startup.phase, theme]);

  return startup;
}
