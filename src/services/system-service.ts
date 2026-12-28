import { getAdapters } from '@/adapters';
import type { LaunchFile } from '@/adapters/native/types';
import type { ResolvedTheme } from '@/core/themes';

export type { LaunchFile } from '@/adapters/native/types';

/** Whether there are other apps that Kanso can hand something to. */
export const isAndroid = (): boolean => getAdapters().nativeHooks.isNativeAndroid();

/**
 * Hides or shows Android's system bars. Does nothing in a browser, where it would switch the
 * whole window in and out of fullscreen each time the reading controls appear.
 */
export async function setImmersiveReading(enabled: boolean): Promise<void> {
  const { nativeHooks } = getAdapters();
  if (nativeHooks.isNativeAndroid()) await nativeHooks.setImmersiveMode(enabled);
}

/** Android's own menu for selected text. Does nothing in a browser. */
export async function setSelectionToolbar(enabled: boolean): Promise<void> {
  await getAdapters().nativeHooks.setSelectionToolbar(enabled);
}

/** Adapts the bars of the system, or of the browser window, to the theme of the app. */
export async function applySystemBarsTheme(theme: ResolvedTheme): Promise<void> {
  const { background } = theme.app;
  await getAdapters().nativeHooks.setSystemBarsTheme({ background, isDark: theme.isDark });
}

/** Reports the last chance to save something. Resolves to a function that stops listening. */
export function onAppHidden(listener: () => void): Promise<() => void> {
  return getAdapters().nativeHooks.onAppHidden(listener);
}

/** Reports that the app is on the screen again. Resolves to a function that stops listening. */
export function onAppShown(listener: () => void): Promise<() => void> {
  return getAdapters().nativeHooks.onAppShown(listener);
}

/**
 * Reports every file that another app asks Kanso to open, starting with the one that it was
 * started with. Resolves to a function that stops listening.
 */
export async function onLaunchFile(listener: (file: LaunchFile) => void): Promise<() => void> {
  const { nativeHooks } = getAdapters();
  // In this order, or a file could arrive in between and get lost.
  const stop = await nativeHooks.onLaunchIntentFile(listener);
  const first = await nativeHooks.getLaunchIntentFile();
  if (first) listener(first);
  return stop;
}
