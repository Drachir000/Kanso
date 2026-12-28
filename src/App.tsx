import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { BottomNav } from '@/components/common/BottomNav';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { StartupError, StartupLoading } from '@/components/common/StartupScreen';
import { highlightVariables, themeVariables } from '@/components/common/theme-variables';
import { Toast } from '@/components/common/Toast';
import { ImageLightbox } from '@/components/lightbox/ImageLightbox';
import { bookPanelTab } from '@/components/panels/BookPanel';
import { lookupPanelTab } from '@/components/panels/LookupPanel';
import { VocabPanel } from '@/components/panels/VocabPanel';
import { resolveTheme } from '@/core/themes';
import { ExplorerPage } from '@/pages/ExplorerPage';
import { JellyfinPage } from '@/pages/JellyfinPage';
import { LibraryPage } from '@/pages/LibraryPage';
import { ReaderPage } from '@/pages/ReaderPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { describeStartupFailure, startApp, type StartupFailure } from '@/services/app-startup';
import { applySystemBarsTheme, onAppHidden } from '@/services/system-service';
import { watchDevice } from '@/store/launch';
import { watchBrightness } from '@/store/brightness-store';
import { useLibraryStore } from '@/store/library-store';
import { useSettingsStore } from '@/store/settings-store';
import { isDialog, isWordPanel, useUiStore } from '@/store/ui-store';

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
  const lightbox = useUiStore((state) => state.lightbox);
  // Messages have to be inside of the dialog that covers the page.
  const showsOwnToast = useUiStore(
    ({ panel }) =>
      isDialog(panel) ||
      isWordPanel(panel) ||
      bookPanelTab(panel) !== null ||
      lookupPanelTab(panel) !== null,
  );
  const hasVocabulary = useUiStore((state) => state.panel?.kind === 'vocabulary');
  const closePanel = useUiStore((state) => state.closePanel);
  useTheme(startup.phase === 'ready');
  useSavingOnExit(startup.phase === 'ready');
  useDeviceEvents(startup.phase === 'ready');
  useBrightnessWhileReading(startup.phase === 'ready');

  if (startup.phase === 'loading') return <StartupLoading />;
  if (startup.phase === 'failed') return <StartupError failure={startup.failure} />;
  return (
    <>
      <CurrentPage savesData={startup.savesData} />
      <BottomNav />
      {hasVocabulary && <VocabPanel />}
      {lightbox && <ImageLightbox image={lightbox} onClose={closePanel} />}
      {!lightbox && !showsOwnToast && <Toast />}
    </>
  );
}

function CurrentPage({ savesData }: { savesData: boolean }) {
  const route = useUiStore((state) => state.route);
  if (route.page === 'reader') return <ReaderPage key={route.bookId} bookId={route.bookId} />;
  if (route.page === 'settings') {
    return <SettingsPage savesData={savesData} section={route.section} />;
  }
  if (route.page === 'jellyfin') return <JellyfinPage />;
  if (route.page === 'explorer') return <ExplorerPage trail={route.trail} />;
  return <LibraryPage route={route} savesData={savesData} />;
}

function useStartup(): Startup {
  const [startup, setStartup] = useState<Startup>({ phase: 'loading' });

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

  return startup;
}

/** Until the saved theme is known, the stylesheet follows the system preference. */
function useTheme(isKnown: boolean): void {
  const id = useSettingsStore((state) => state.theme);
  const customTheme = useSettingsStore((state) => state.customTheme);
  const theme = useMemo(() => resolveTheme(id, customTheme), [id, customTheme]);

  // Before the browser draws the first page.
  useLayoutEffect(() => {
    if (!isKnown) return;
    const { dataset, style } = document.documentElement;
    dataset.theme = theme.id;
    style.colorScheme = theme.isDark ? 'dark' : 'light';
    const variables: Record<string, string> = {
      ...themeVariables(theme),
      ...highlightVariables(theme),
    };
    for (const [name, value] of Object.entries(variables)) {
      style.setProperty(name, value);
    }
  }, [isKnown, theme]);

  useEffect(() => {
    if (!isKnown) return;
    applySystemBarsTheme(theme).catch((error: unknown) =>
      console.error('Could not adapt the system bars', error),
    );
  }, [isKnown, theme]);
}

/** Settings from sliders are saved with a short delay, which the app may not live to see. */
function useSavingOnExit(isKnown: boolean): void {
  useEffect(() => {
    if (!isKnown) return;
    const listening = onAppHidden(() => void useSettingsStore.getState().flush());
    return () => void listening.then((stop) => stop());
  }, [isKnown]);
}

/** Here and not in the reader, so that it stays the same from one volume to the next. */
function useBrightnessWhileReading(isKnown: boolean): void {
  const isReading = useUiStore((state) => state.route.page === 'reader') && isKnown;
  useEffect(() => (isReading ? watchBrightness() : undefined), [isReading]);
}

/** Files that other apps hand over, new books in watched folders, and what servers should know. */
function useDeviceEvents(isKnown: boolean): void {
  useEffect(() => (isKnown ? watchDevice() : undefined), [isKnown]);
}
