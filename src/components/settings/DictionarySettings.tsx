import { BookMarked, Download, FileUp, Trash2 } from 'lucide-react';
import { useEffect, useId, useState, type SubmitEvent } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { FIELD, SMALL_BUTTON } from '@/components/common/styles';
import { Switch } from '@/components/common/Switch';
import type { DictPack } from '@/core/dictionary';
import { formatFileSize } from '@/core/image-file';
import { languageName } from '@/core/library-filter';
import { usePackStore, type PackActivity } from '@/store/pack-store';
import { useUiStore } from '@/store/ui-store';

/** The installed dictionaries, and how to get more. */
export function DictionarySettings() {
  const { packs, activity, load, importFile } = usePackStore();
  const openPanel = useUiStore((state) => state.openPanel);
  useEffect(() => void load(), [load]);

  return (
    <section aria-labelledby="dictionaries" className="mt-10 max-w-xl">
      <h2 id="dictionaries" tabIndex={-1} className="scroll-mt-24 font-medium outline-none">
        Dictionaries
      </h2>
      <p className="mt-1 text-sm text-muted">
        Look up words from your books without a connection. Dictionaries are files that you add
        yourself.
      </p>
      {packs && packs.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {packs.map((pack) => (
            <li key={pack.id}>
              <PackRow pack={pack} />
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={activity !== null}
          onClick={() => void importFile()}
          className={SMALL_BUTTON}
        >
          <FileUp aria-hidden size={18} strokeWidth={1.75} />
          Import dictionary (.db)
        </button>
        <button
          type="button"
          onClick={() => openPanel({ kind: 'vocabulary' })}
          className={SMALL_BUTTON}
        >
          <BookMarked aria-hidden size={18} strokeWidth={1.75} />
          Saved words
        </button>
      </div>
      <DownloadForm />
      {activity && <Activity activity={activity} />}
    </section>
  );
}

function PackRow({ pack }: { pack: DictPack }) {
  const { toggle, remove } = usePackStore();
  const { id, name, language, version, entryCount, kanjiCount, fileSize, attribution } = pack;
  const facts = [
    language && languageName(language),
    `${entryCount.toLocaleString('en')} ${entryCount === 1 ? 'word' : 'words'}`,
    kanjiCount > 0 && `${kanjiCount.toLocaleString('en')} kanji`,
    formatFileSize(fileSize),
    version,
  ].filter(Boolean);
  return (
    <article aria-label={name} className="py-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 grow break-words">
          <Switch
            label={name}
            checked={pack.enabled}
            onChange={(enabled) => void toggle(id, enabled)}
          />
        </div>
        <IconButton icon={Trash2} label={`Delete ${name}`} onClick={() => void remove(pack)} />
      </div>
      <p className="text-sm text-muted">{facts.join(' · ')}</p>
      {attribution && <p className="mt-1 text-xs break-words text-muted">{attribution}</p>}
    </article>
  );
}

function DownloadForm() {
  const id = useId();
  const activity = usePackStore((state) => state.activity);
  const download = usePackStore((state) => state.download);
  const [address, setAddress] = useState('');

  const start = async () => {
    if (await download(address)) setAddress('');
  };
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (address.trim() !== '' && activity === null) void start();
  };
  return (
    <form onSubmit={onSubmit} className="mt-4">
      <label htmlFor={id} className="text-sm font-medium">
        Download from an address
      </label>
      <div className="mt-2 flex gap-2">
        <input
          id={id}
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://…/dictionary.db"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          className={`${FIELD} h-11`}
        />
        <button
          type="submit"
          disabled={address.trim() === '' || activity !== null}
          className={`shrink-0 ${SMALL_BUTTON}`}
        >
          <Download aria-hidden size={18} strokeWidth={1.75} />
          Download
        </button>
      </div>
    </form>
  );
}

function Activity({ activity }: { activity: PackActivity }) {
  const isDownloading = activity.kind === 'downloading';
  const { received, total } = isDownloading ? activity : { received: 0, total: null };
  const isWaiting = total === null || received >= total;
  return (
    <div className="mt-3 text-sm text-muted">
      <progress
        aria-label="Adding dictionary"
        {...(!isWaiting && { max: total, value: received })}
        className="block h-1 w-full accent-accent"
      />
      <p className="mt-1">
        {received === 0
          ? 'Adding the dictionary…'
          : total === null
            ? formatFileSize(received)
            : `${formatFileSize(received)} of ${formatFileSize(total)}`}
      </p>
    </div>
  );
}
