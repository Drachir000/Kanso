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

/**
 * Runs changes in the order they were made. Deleting something that was just edited has to wait
 * until that is saved, or undoing it would bring back the old text.
 */
export function createQueue(): (change: () => Promise<void>) => Promise<void> {
  let last: Promise<unknown> = Promise.resolve();
  return (change) => {
    const result = last.then(change);
    last = result.catch(() => undefined);
    return result;
  };
}
