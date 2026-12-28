import { Download, Upload } from 'lucide-react';
import { SMALL_BUTTON } from '@/components/common/styles';
import { useBackupStore } from '@/store/backup-store';
import { useUiStore } from '@/store/ui-store';
import { RestoreDialog } from './RestoreDialog';

/** Everything the reader has made, as one file that they can take to another device. */
export function BackupSettings() {
  const { isBusy, exportAll, pick } = useBackupStore();
  const isRestoring = useUiStore((state) => state.panel?.kind === 'restore-backup');
  return (
    <section aria-labelledby="backup" className="mt-10 max-w-xl">
      <h2 id="backup" className="font-medium">
        Backup & Restore
      </h2>
      <p className="mt-1 text-sm text-muted">
        One file with your progress, notes, shelves, series, saved words, reading time and settings.
        It has no books in it. For your safety, passwords and API keys are left out as well.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void exportAll()}
          className={SMALL_BUTTON}
        >
          <Download aria-hidden size={16} />
          Export Backup (.json)
        </button>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void pick()}
          className={SMALL_BUTTON}
        >
          <Upload aria-hidden size={16} />
          Import & Merge Backup (.json)
        </button>
      </div>
      {isRestoring && <RestoreDialog />}
    </section>
  );
}
