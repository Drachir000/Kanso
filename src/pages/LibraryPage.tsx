import { Settings } from 'lucide-react';
import { IconButton } from '@/components/common/IconButton';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { useUiStore } from '@/store/ui-store';

export function LibraryPage({ savesData }: { savesData: boolean }) {
  const openPage = useUiStore((state) => state.openPage);

  return (
    <SafeAreaFrame
      header={
        <>
          <h1 className="grow font-serif text-2xl">Library</h1>
          <IconButton icon={Settings} label="Settings" onClick={() => openPage('settings')} />
        </>
      }
    >
      {!savesData && (
        <p role="status" className="mt-2 rounded-lg border border-line bg-surface p-4 text-sm">
          This browser window can’t save data. Anything you do here is gone once you close it. Use a
          regular window to keep your library.
        </p>
      )}
      <div className="m-auto max-w-xs py-16 text-center">
        <p className="font-serif text-xl">Your library is empty</p>
        <p className="mt-2 text-balance text-muted">Books and manga you add will appear here.</p>
      </div>
    </SafeAreaFrame>
  );
}
