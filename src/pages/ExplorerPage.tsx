import {
  ArrowLeft,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { Fragment, useEffect, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/common/Dialog';
import { IconButton } from '@/components/common/IconButton';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { MAIN_BUTTON, OUTLINED_BUTTON, SMALL_BUTTON } from '@/components/common/styles';
import { Switch } from '@/components/common/Switch';
import { extensionOf } from '@/core/device-path';
import { formatFileSize } from '@/core/image-file';
import type { WatchedFolder } from '@/core/types';
import type { DirectoryEntry } from '@/services/folder-service';
import { useExplorerStore } from '@/store/explorer-store';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore, type Crumb } from '@/store/ui-store';

/** The folders of the device, to find books in them and to watch them for new ones. */
export function ExplorerPage({ trail }: { trail: readonly Crumb[] }) {
  const load = useExplorerStore((state) => state.load);
  const refresh = useLibraryStore((state) => state.refresh);
  const panel = useUiStore((state) => state.panel);
  const folder = trail.at(-1);

  useEffect(() => void load(), [load]);
  // To know which files are in the library already.
  useEffect(() => void refresh(), [refresh]);

  return (
    <>
      {folder ? <FolderView trail={trail} folder={folder} /> : <Start />}
      {panel?.kind === 'forget-folder' && <ForgetDialog folder={panel.folder} />}
    </>
  );
}

const openFolder = (trail: readonly Crumb[]) =>
  useUiStore.getState().openPage({ page: 'explorer', trail });

/** Where browsing starts: places, and the folders that are watched. */
function Start() {
  const { access, locations, watched, pickFolder } = useExplorerStore();
  const activity = useLibraryStore((state) => state.activity);
  const importBooks = useLibraryStore((state) => state.importBooks);
  const openPanel = useUiStore((state) => state.openPanel);
  const needsAccess = access?.canAskForAllFiles === true && !access.hasAllFiles;

  return (
    <SafeAreaFrame header={<h1 className="grow font-serif text-2xl">Explorer</h1>}>
      {needsAccess && <AccessRequest canPickFolder={access.canPickFolder} />}
      {access && !needsAccess && (
        <p className="mt-1 max-w-prose text-muted">
          {access.canPickFolder
            ? 'Open a folder on this device to find books and comics in it. Kanso never changes your files.'
            : 'This browser can’t open folders, but you can still add any number of books at once.'}
        </p>
      )}
      {access && (
        <div className="mt-4 flex flex-wrap gap-2">
          {access.canPickFolder && !needsAccess && (
            <button
              type="button"
              onClick={() => void pickFolder()}
              className={access.hasAllFiles ? OUTLINED_BUTTON : MAIN_BUTTON}
            >
              Pick Folder
            </button>
          )}
          <button
            type="button"
            disabled={activity !== null}
            onClick={() => void importBooks()}
            className={access.canPickFolder ? OUTLINED_BUTTON : MAIN_BUTTON}
          >
            Import Books from Device
          </button>
        </div>
      )}
      {locations.length > 0 && (
        <Section title="Folders">
          {locations.map(({ label, path, isPicked }) => (
            <li key={path} className="flex items-center">
              <FolderButton label={label} onClick={() => openFolder([{ label, path }])} />
              {isPicked && (
                <IconButton
                  icon={Trash2}
                  label={`Remove access to ${label}`}
                  onClick={() => openPanel({ kind: 'forget-folder', folder: { label, path } })}
                />
              )}
            </li>
          ))}
        </Section>
      )}
      {watched.length > 0 && (
        <Section title="Watched folders">
          {watched.map((folder) => (
            <WatchedRow key={folder.id} folder={folder} />
          ))}
        </Section>
      )}
    </SafeAreaFrame>
  );
}

function AccessRequest({ canPickFolder }: { canPickFolder: boolean }) {
  const { askForAllFiles, pickFolder } = useExplorerStore();
  return (
    <section
      aria-labelledby="access-heading"
      className="mt-2 rounded-xl border border-line bg-surface p-5"
    >
      <h2 id="access-heading" className="font-serif text-xl">
        Find books on your phone
      </h2>
      <p className="mt-2 text-muted">
        To browse all folders, Kanso needs access to your files. Books are then read right from
        where they are, so they take up no extra space. Kanso never changes or uploads them.
      </p>
      <p className="mt-2 text-muted">
        Android opens its settings for this. If you’d rather not, pick a single folder instead.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => void askForAllFiles()} className={MAIN_BUTTON}>
          Grant All Files Access
        </button>
        {canPickFolder && (
          <button type="button" onClick={() => void pickFolder()} className={OUTLINED_BUTTON}>
            Pick Folder Instead
          </button>
        )}
      </div>
    </section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-1 font-medium">{title}</h2>
      <ul aria-label={title} className="divide-y divide-line">
        {children}
      </ul>
    </section>
  );
}

function FolderButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-14 min-w-0 grow cursor-pointer items-center gap-4 text-left"
    >
      <Folder aria-hidden size={22} strokeWidth={1.75} className="shrink-0 text-accent" />
      <span className="min-w-0 grow truncate">{label}</span>
      <ChevronRight aria-hidden size={18} className="shrink-0 text-muted" />
    </button>
  );
}

function WatchedRow({ folder }: { folder: WatchedFolder }) {
  const { setWatched } = useExplorerStore.getState();
  const crumb = { label: folder.displayName, path: folder.path };
  return (
    <li className="flex items-center gap-2 py-1">
      <button
        type="button"
        onClick={() => openFolder([crumb])}
        className="flex min-h-14 min-w-0 grow cursor-pointer items-center gap-4 text-left"
      >
        <FolderOpen aria-hidden size={22} strokeWidth={1.75} className="shrink-0 text-accent" />
        <span className="min-w-0 grow">
          <span className="block truncate">{folder.displayName}</span>
          <span className="block truncate text-sm text-muted">{describeLastScan(folder)}</span>
        </span>
      </button>
      <ScanButton folder={folder} />
      <IconButton
        icon={X}
        label={`Stop watching ${folder.displayName}`}
        onClick={() => void setWatched(crumb, false)}
      />
    </li>
  );
}

const describeLastScan = ({ lastScannedAt }: WatchedFolder): string =>
  lastScannedAt === null
    ? 'Not looked through yet'
    : `Last scan ${new Date(lastScannedAt).toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;

function ScanButton({ folder }: { folder: WatchedFolder }) {
  const { isScanning, scanFolder } = useExplorerStore();
  return (
    <button
      type="button"
      disabled={isScanning}
      onClick={() => void scanFolder(folder.id)}
      className={`${SMALL_BUTTON} shrink-0`}
    >
      <RefreshCw
        aria-hidden
        size={16}
        strokeWidth={1.75}
        className={isScanning ? 'motion-safe:animate-spin' : undefined}
      />
      {isScanning ? 'Scanning…' : 'Scan Now'}
    </button>
  );
}

/** What is in one folder. */
function FolderView({ trail, folder }: { trail: readonly Crumb[]; folder: Crumb }) {
  const { listing, selection, watched, openFolder: read, clearSelection } = useExplorerStore();
  const { addSelected, setWatched } = useExplorerStore.getState();
  const goBack = useUiStore((state) => state.goBack);
  const activity = useLibraryStore((state) => state.activity);
  const { path } = folder;
  const own = watched.find((one) => one.path === path);
  const isCurrent = listing?.path === path;
  const count = selection.size;

  useEffect(() => void read(path), [read, path]);

  return (
    <SafeAreaFrame
      header={
        count > 0 ? (
          <>
            <IconButton icon={X} label="Clear selection" onClick={clearSelection} />
            <h1 className="grow font-serif text-xl">{count} selected</h1>
            {/* Not a direct child, because the header moves icons to its edge. */}
            <div>
              <button
                type="button"
                disabled={activity !== null}
                onClick={() => void addSelected()}
                className={`${SMALL_BUTTON} bg-ink text-bg hover:bg-ink`}
              >
                Add to library
              </button>
            </div>
          </>
        ) : (
          <>
            <IconButton icon={ArrowLeft} label="Back" onClick={goBack} />
            <h1 className="min-w-0 grow truncate font-serif text-2xl">{folder.label}</h1>
          </>
        )
      }
    >
      <Breadcrumbs trail={trail} />
      <div className="mt-2 rounded-xl border border-line px-4 py-2">
        <Switch
          label="Watch Folder"
          checked={own !== undefined}
          onChange={(isWatched) => void setWatched(folder, isWatched)}
        />
        <div className="flex items-center justify-between gap-3 pb-1">
          <p className="text-sm text-muted">
            {own ? describeLastScan(own) : 'Adds new books in it by itself when you open Kanso.'}
          </p>
          {own && <ScanButton folder={own} />}
        </div>
      </div>
      {isCurrent && listing.entries && <Entries trail={trail} entries={listing.entries} />}
      {isCurrent && listing.problem && (
        <FolderProblem problem={listing.problem} onRetry={() => void read(path)} />
      )}
    </SafeAreaFrame>
  );
}

function Breadcrumbs({ trail }: { trail: readonly Crumb[] }) {
  const openCrumb = useUiStore((state) => state.openCrumb);
  return (
    <nav
      aria-label="Folders above"
      className="-mx-1 flex flex-wrap items-center text-sm text-muted"
    >
      <CrumbButton label="Explorer" onClick={() => openCrumb(0)} />
      {trail.map(({ label, path }, index) => (
        <Fragment key={path}>
          <ChevronRight aria-hidden size={14} className="shrink-0" />
          {index < trail.length - 1 ? (
            <CrumbButton label={label} onClick={() => openCrumb(index + 1)} />
          ) : (
            <span aria-current="page" className="max-w-full truncate px-1 text-ink">
              {label}
            </span>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

function CrumbButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-11 max-w-full cursor-pointer truncate px-1 hover:text-ink"
    >
      {label}
    </button>
  );
}

function Entries(props: { trail: readonly Crumb[]; entries: readonly DirectoryEntry[] }) {
  const { trail, entries } = props;
  const books = useLibraryStore((state) => state.books);
  // Only knows files that are read in place. The others turn out to be known when they are added.
  const known = new Set(books?.map(({ filePath }) => filePath));
  if (entries.length === 0) {
    return <p className="py-8 text-muted">There are no books, comics or folders in here.</p>;
  }
  return (
    <ul aria-label="Files and folders" className="mt-2 divide-y divide-line">
      {entries.map((entry) => (
        <li key={entry.path} className="flex items-center gap-1">
          {entry.isDirectory ? (
            <FolderButton
              label={entry.name}
              onClick={() => openFolder([...trail, { label: entry.name, path: entry.path }])}
            />
          ) : (
            <FileRow entry={entry} isKnown={known.has(entry.path)} />
          )}
        </li>
      ))}
    </ul>
  );
}

function FileRow({ entry, isKnown }: { entry: DirectoryEntry; isKnown: boolean }) {
  const { selection, toggle, openEntry } = useExplorerStore();
  const isBusy = useLibraryStore((state) => state.activity !== null);
  const details = [extensionOf(entry.name).toUpperCase()];
  // Some storage providers of Android do not know it.
  if (entry.size > 0) details.push(formatFileSize(entry.size));
  if (isKnown) details.push('In your library');
  return (
    <>
      <button
        type="button"
        disabled={isBusy}
        onClick={() => void openEntry(entry)}
        className="flex min-h-14 min-w-0 grow cursor-pointer items-center gap-4 py-2 text-left disabled:cursor-default"
      >
        <FileText aria-hidden size={22} strokeWidth={1.75} className="shrink-0 text-muted" />
        <span className="min-w-0 grow">
          <span className="line-clamp-2 break-words">{entry.name}</span>
          <span className="block text-sm text-muted tabular-nums">{details.join(' · ')}</span>
        </span>
      </button>
      <label className="-mr-3 grid size-12 shrink-0 cursor-pointer place-items-center">
        <input
          type="checkbox"
          aria-label={`Select ${entry.name}`}
          checked={selection.has(entry.path)}
          onChange={() => toggle(entry.path)}
          className="size-5 accent-accent"
        />
      </label>
    </>
  );
}

const PROBLEM_TEXT = {
  missing: 'This folder isn’t there any more. It may have been moved, renamed or deleted.',
  'no-access': 'Kanso may not look into this folder right now.',
  unknown: 'This folder couldn’t be opened.',
} as const;

function FolderProblem(props: { problem: keyof typeof PROBLEM_TEXT; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-4 py-8 text-muted">
      <p>{PROBLEM_TEXT[props.problem]}</p>
      {/* Browsers only ask for access again right after a tap or click. */}
      <button type="button" onClick={props.onRetry} className={`${SMALL_BUTTON} text-ink`}>
        {props.problem === 'no-access' ? 'Allow access' : 'Try again'}
      </button>
    </div>
  );
}

function ForgetDialog({ folder }: { folder: Crumb }) {
  const closePanel = useUiStore((state) => state.closePanel);
  const forgetFolder = useExplorerStore((state) => state.forgetFolder);
  return (
    <ConfirmDialog
      title={`Remove access to “${folder.label}”?`}
      action="Remove"
      onConfirm={() => {
        closePanel();
        void forgetFolder(folder);
      }}
    >
      Kanso no longer looks into this folder. Books that are read right from it can’t be opened
      until you pick it again. Your files are not touched.
    </ConfirmDialog>
  );
}
