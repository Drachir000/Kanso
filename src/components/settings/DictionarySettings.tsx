import { BookMarked, Download, FileUp, Languages, Trash2 } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode, type SubmitEvent } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { PackInstall } from '@/components/common/PackInstall';
import { SearchField } from '@/components/common/SearchField';
import { FIELD, SMALL_BUTTON } from '@/components/common/styles';
import { Switch } from '@/components/common/Switch';
import type { DictPack } from '@/core/dictionary';
import {
  describeWordCount,
  DICTIONARY_CATALOG,
  downloadSizeOf,
  type CatalogPack,
} from '@/core/dictionary-catalog';
import { formatFileSize } from '@/core/image-file';
import { languageName } from '@/core/library-filter';
import { usePackStore, type PackActivity } from '@/store/pack-store';
import { useUiStore } from '@/store/ui-store';

/** More would only make the page long. Typing finds the others. */
const MAX_LISTED = 25;

/** The installed dictionaries, and how to get more. */
export function DictionarySettings() {
  const { packs, load } = usePackStore();
  const openPanel = useUiStore((state) => state.openPanel);
  useEffect(() => void load(), [load]);

  const available = DICTIONARY_CATALOG.filter((pack) => !isInstalled(pack, packs));
  return (
    <section aria-labelledby="dictionaries" className="mt-10 max-w-xl">
      <h2 id="dictionaries" tabIndex={-1} className="scroll-mt-24 font-medium outline-none">
        Dictionaries
      </h2>
      <p className="mt-1 text-sm text-muted">Look up words from your books without a connection.</p>
      {packs && packs.length > 0 && (
        <Part title="Installed">
          <ul className={LIST}>
            {packs.map((pack) => (
              <li key={pack.id}>
                <PackRow pack={pack} />
              </li>
            ))}
          </ul>
        </Part>
      )}
      <button
        type="button"
        onClick={() => openPanel({ kind: 'vocabulary' })}
        className={`mt-3 ${SMALL_BUTTON}`}
      >
        <BookMarked aria-hidden size={18} strokeWidth={1.75} />
        Saved words
      </button>
      {/* Nothing is offered that may already be there. */}
      {packs && (
        <Part title="Available">
          <p className="mt-1 text-sm text-muted">
            Free dictionaries. Each one is downloaded once and then works offline.
          </p>
          {available.length > 0 && <CatalogList packs={available} />}
          <MoreLanguages />
        </Part>
      )}
      <Part title="Import custom pack">
        <p className="mt-1 text-sm text-muted">For dictionary files that were made for Kanso.</p>
        <CustomImport />
      </Part>
    </section>
  );
}

const LIST = 'mt-3 divide-y divide-line border-y border-line';

const isInstalled = (pack: CatalogPack, packs: readonly DictPack[] | null) =>
  packs?.some(({ id }) => id === pack.id) ?? false;

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-6">
      <h3 id={id} className="text-sm font-medium">
        {title}
      </h3>
      {children}
    </section>
  );
}

function CatalogList({ packs }: { packs: readonly CatalogPack[] }) {
  return (
    <ul className={LIST}>
      {packs.map((pack) => (
        <li key={pack.id} aria-label={pack.name} className="py-3">
          <p className="text-sm font-medium break-words">{pack.name}</p>
          <p className="mt-1 text-sm break-words text-muted">
            {[
              languageName(pack.language),
              describeWordCount(pack.wordCount),
              pack.publisher !== pack.name && pack.publisher,
              pack.license,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <PackInstall pack={pack} label="Install" description={describeInstall(pack)} />
        </li>
      ))}
    </ul>
  );
}

/** Dictionaries that are not in the app. The list comes from the web, so it takes a tap to see it. */
function MoreLanguages() {
  const { packs, morePacks, isLoadingMore, loadMore } = usePackStore();
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const toggle = () => {
    setIsOpen(!isOpen);
    if (!isOpen) void loadMore();
  };

  const found = (morePacks ?? []).filter(
    (pack) =>
      !isInstalled(pack, packs) && pack.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const hidden = found.length - MAX_LISTED;
  return (
    <>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={toggle}
        className={`mt-3 ${SMALL_BUTTON}`}
      >
        <Languages aria-hidden size={18} strokeWidth={1.75} />
        Browse more languages
      </button>
      {isOpen && (
        <div aria-busy={isLoadingMore} className="mt-3">
          {isLoadingMore && <p className="text-sm text-muted">Loading the list…</p>}
          {morePacks && (
            <>
              <SearchField
                label="Find a language"
                placeholder="Find a language"
                value={filter}
                onChange={setFilter}
              />
              <p className="mt-3 text-sm text-muted">
                Made by the FreeDict project. All of them have a free licence, which you can read
                here after installing one.
              </p>
              {found.length > 0 && <CatalogList packs={found.slice(0, MAX_LISTED)} />}
              <p role="status" className="mt-3 text-sm text-muted empty:hidden">
                {found.length === 0 && 'No dictionary found.'}
                {hidden > 0 && `And ${hidden} more. Type a language to find yours.`}
              </p>
            </>
          )}
        </div>
      )}
    </>
  );
}

const describeInstall = (pack: CatalogPack) =>
  `Install ${pack.name} (${formatFileSize(downloadSizeOf(pack))})`;

function CustomImport() {
  const activity = usePackStore((state) => state.activity);
  const importFile = usePackStore((state) => state.importFile);
  return (
    <>
      <button
        type="button"
        disabled={activity !== null}
        onClick={() => void importFile()}
        className={`mt-3 ${SMALL_BUTTON}`}
      >
        <FileUp aria-hidden size={18} strokeWidth={1.75} />
        Import dictionary (.db)
      </button>
      <DownloadForm />
      {activity && <Activity activity={activity} />}
    </>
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
        className="block h-1 w-full"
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
