import { createQueue } from '@/core/queue';
import { toBookFile } from '@/services/library-service';
import { syncPending } from '@/services/jellyfin-service';
import { onAppShown, onLaunchFile, type LaunchFile } from '@/services/system-service';
import { useExplorerStore } from './explorer-store';
import { useLibraryStore } from './library-store';

/** Two files may arrive at once. The last one stays open. */
const inOrder = createQueue();

/** An import that is going on must not swallow a file that somebody is waiting for. */
function whenIdle(): Promise<void> {
  return new Promise((resolve) => {
    const check = ({ activity }: { activity: string | null }) => {
      if (activity !== null) return false;
      resolve();
      return true;
    };
    if (check(useLibraryStore.getState())) return;
    const stop = useLibraryStore.subscribe((state) => {
      if (check(state)) stop();
    });
  });
}

/**
 * Opens a file that another app has handed over. Access to a `content://` address ends soon, so that
 * file is copied. A real path stays readable.
 */
export function openLaunchFile({ name, path, storageKind }: LaunchFile): Promise<void> {
  const file = { ...toBookFile({ name, path }), staysAccessible: storageKind === 'external' };
  return inOrder(async () => {
    await whenIdle();
    await useLibraryStore.getState().openFile(file);
  });
}

/**
 * Reacts to what happens outside of the app: files that are opened with it, folders that may have
 * new books, and servers that can be reached again. Returns a function that stops.
 */
export function watchDevice(): () => void {
  const catchUp = () => {
    void useExplorerStore.getState().scanQuietly();
    void syncPending();
  };
  const listening = [
    // First, so that nobody waits for a scan.
    onLaunchFile((file) => void openLaunchFile(file)).then((stop) => {
      catchUp();
      return stop;
    }),
    onAppShown(catchUp),
  ];
  return () => {
    for (const stopped of listening) {
      stopped.then(
        (stop) => stop(),
        () => undefined,
      );
    }
  };
}
