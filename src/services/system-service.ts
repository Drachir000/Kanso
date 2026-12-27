import { getAdapters } from '@/adapters';

/**
 * Hides or shows Android's system bars. Does nothing in a browser, where it would switch the
 * whole window in and out of fullscreen each time the reading controls appear.
 */
export async function setImmersiveReading(enabled: boolean): Promise<void> {
  const { nativeHooks } = getAdapters();
  if (nativeHooks.isNativeAndroid()) await nativeHooks.setImmersiveMode(enabled);
}
