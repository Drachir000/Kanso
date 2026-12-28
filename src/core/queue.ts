/**
 * Runs changes one after another, in the order they were made. For example, deleting something that
 * was just edited has to wait until that is saved, or undoing it would bring back the old text. A
 * change that fails does not stop the next one.
 */
export function createQueue(): <T>(change: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (change) => {
    const result = last.then(change);
    last = result.catch(() => undefined);
    return result;
  };
}
