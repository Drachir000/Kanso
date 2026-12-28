import { useUiStore } from './ui-store';

export const notify = (
  ...message: Parameters<ReturnType<typeof useUiStore.getState>['showToast']>
): void => useUiStore.getState().showToast(...message);

/** Runs a change and tells the reader if it failed. Resolves to whether it worked. */
export async function attempt(change: () => Promise<unknown>, failure: string): Promise<boolean> {
  try {
    await change();
    return true;
  } catch (error) {
    console.error(failure, error);
    notify(failure);
    return false;
  }
}
