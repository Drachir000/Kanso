import { useEffect, useState } from 'react';
import { Dialog } from '@/components/common/Dialog';
import { MAIN_BUTTON, PLAIN_BUTTON } from '@/components/common/styles';
import { formatDateTime } from '@/core/date-format';
import type { BackupPreview } from '@/services/backup-service';
import { useBackupStore } from '@/store/backup-store';
import { describeMissingBooks } from '@/store/restore-message';
import { useUiStore } from '@/store/ui-store';

/** Shows what is in a backup before anything happens. */
export function RestoreDialog() {
  const { picked, isBusy, restore } = useBackupStore();
  const closePanel = useUiStore((state) => state.closePanel);
  const [includeSettings, setIncludeSettings] = useState(false);
  // After a reload of the page, there is no file any more.
  useEffect(() => {
    if (!picked) closePanel();
  }, [picked, closePanel]);
  if (!picked) return null;
  const { preview } = picked;

  return (
    <Dialog title="Restore this backup?" isCalm>
      <p className="-mt-4 text-sm text-muted">
        Saved on {formatDateTime(Date.parse(preview.exportedAt))}
      </p>
      <Contents preview={preview} />
      <MissingBooks titles={preview.unmatchedBooks} />
      {preview.hasSettings && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={includeSettings}
            onChange={(event) => setIncludeSettings(event.target.checked)}
            className="size-5 shrink-0 accent-accent"
          />
          Also restore themes & reader settings
        </label>
      )}
      <p className="text-sm text-muted">
        This is added to what you have, and the latest position in each book wins. Nothing is
        deleted, but notes that you deleted after this backup come back.
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={closePanel} className={PLAIN_BUTTON}>
          Cancel
        </button>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void restore({ includeSettings })}
          className={MAIN_BUTTON}
        >
          Restore
        </button>
      </div>
    </Dialog>
  );
}

function Contents({ preview }: { preview: BackupPreview }) {
  const rows: readonly [label: string, value: string | number][] = [
    ['Books on this device', `${preview.matchedLocalBooks} of ${preview.bookCount}`],
    ['Reading positions', preview.progressCount],
    ['Bookmarks', preview.bookmarkCount],
    ['Highlights', preview.highlightCount],
    ['Shelves', preview.shelfCount],
    ['Glossary entries', preview.glossaryCount],
    ['Saved words', preview.vocabCount],
    ['Reading sessions', preview.sessionCount],
  ];
  return (
    <dl className="divide-y divide-line border-y border-line text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 py-2">
          <dt className="text-muted">{label}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function MissingBooks({ titles }: { titles: readonly string[] }) {
  const message = describeMissingBooks(titles);
  if (message === null) return null;
  return (
    <div className="text-sm">
      <p>{message} Add what is missing and restore this backup again to get the rest.</p>
      <details className="mt-1 text-muted">
        <summary className="min-h-8 cursor-pointer content-center">Show titles</summary>
        <ul className="list-inside list-disc">
          {titles.map((title, index) => (
            <li key={index} className="break-words">
              {title}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
