import { LogIn, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { SearchField } from '@/components/common/SearchField';
import { Select } from '@/components/common/Select';
import { SMALL_BUTTON } from '@/components/common/styles';
import { Tabs } from '@/components/common/Tabs';
import { GRID } from '@/components/library/BookGrid';
import type { JellyfinSort } from '@/core/jellyfin';
import type { JellyfinAccount } from '@/services/jellyfin-service';
import { describeServerProblem, downloadKey, useJellyfinStore } from '@/store/jellyfin-store';
import { useUiStore } from '@/store/ui-store';
import { ServerBookCard } from './ServerBookCard';

const SORTS: Readonly<Record<JellyfinSort, string>> = { title: 'Title', added: 'Date added' };

/** More would not fit next to each other on a phone. */
const MAX_TABS = 3;

/** The book libraries of a server, one at a time. */
export function ServerBrowser({ server }: { server: JellyfinAccount }) {
  const { libraries, libraryId, showLibrary } = useJellyfinStore();
  const isEmpty = libraries?.length === 0;
  if (!libraries || libraryId === null) {
    return (
      <>
        <Problem server={server} />
        {isEmpty ? (
          <Hint title="This server has no books">
            Kanso shows the libraries that have the type “Books” in Jellyfin.
          </Hint>
        ) : (
          <Loading />
        )}
      </>
    );
  }

  const books = (
    <>
      <Problem server={server} />
      <Books server={server} />
    </>
  );
  if (libraries.length === 1) return books;
  if (libraries.length > MAX_TABS) {
    return (
      <>
        <div className="mb-2 sm:max-w-xs">
          <Select
            label="Library"
            options={Object.fromEntries(libraries.map(({ id, name }) => [id, name]))}
            value={libraryId}
            onChange={(id) => void showLibrary(id)}
          />
        </div>
        {books}
      </>
    );
  }
  return (
    <Tabs
      label="Libraries"
      tabs={libraries.map(({ id, name }) => ({ value: id, label: name }))}
      value={libraryId}
      onChange={(id) => void showLibrary(id)}
      isPage
    >
      {books}
    </Tabs>
  );
}

function Books({ server }: { server: JellyfinAccount }) {
  const { sort, searchTerm, items, nextIndex, isLoading, downloads } = useJellyfinStore();
  const { setSort, setSearchTerm, loadMore } = useJellyfinStore();
  return (
    <>
      <search className="mb-5 grid gap-2 sm:grid-cols-[1fr_auto]">
        <SearchField
          label="Search this library"
          placeholder="Search this library"
          value={searchTerm}
          onChange={setSearchTerm}
        />
        <Select
          label="Sort by"
          options={SORTS}
          value={sort}
          onChange={(chosen) => void setSort(chosen)}
          prefix="By "
        />
      </search>
      {!items && <Loading />}
      {items?.length === 0 &&
        (searchTerm.trim() === '' ? (
          <Hint title="This library is empty">Books you add to it in Jellyfin appear here.</Hint>
        ) : (
          <p role="status" className="py-12 text-center text-muted">
            No books match.
          </p>
        ))}
      {items && items.length > 0 && (
        <ul aria-label="Books on the server" aria-busy={isLoading} className={GRID}>
          {items.map((item) => (
            <ServerBookCard
              key={item.id}
              serverId={server.id}
              item={item}
              download={downloads.get(downloadKey(server.id, item.id)) ?? null}
            />
          ))}
        </ul>
      )}
      {nextIndex !== null && (
        <button
          type="button"
          disabled={isLoading}
          onClick={() => void loadMore()}
          className={`${SMALL_BUTTON} mx-auto my-4`}
        >
          {isLoading ? 'Loading…' : 'Show more'}
        </button>
      )}
    </>
  );
}

function Loading() {
  const { isLoading } = useJellyfinStore();
  return isLoading ? (
    <p role="status" className="py-12 text-center text-muted">
      Loading…
    </p>
  ) : null;
}

/** Says why there is nothing new, and what can be done about it. */
function Problem({ server }: { server: JellyfinAccount }) {
  const { problem, isLoading, retry } = useJellyfinStore();
  const openPanel = useUiStore((state) => state.openPanel);
  const openSection = useUiStore((state) => state.openSection);
  if (problem === null) return null;
  const needsLogin = problem === 'signed-out' || problem === 'moved';
  return (
    <div className="mb-5 rounded-xl border border-line bg-surface p-4">
      <p role="alert">{describeServerProblem(problem)}</p>
      <p className="mt-1 text-sm text-muted">
        Books you have downloaded are in your library, and work without the server.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {needsLogin ? (
          <button
            type="button"
            onClick={() => openPanel({ kind: 'server-login', serverId: server.id })}
            className={SMALL_BUTTON}
          >
            <LogIn aria-hidden size={18} strokeWidth={1.75} />
            Sign in again
          </button>
        ) : (
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void retry()}
            className={SMALL_BUTTON}
          >
            <RefreshCw aria-hidden size={18} strokeWidth={1.75} />
            Retry
          </button>
        )}
        <button
          type="button"
          onClick={() => openSection({ page: 'library' })}
          className={SMALL_BUTTON}
        >
          Go to library
        </button>
      </div>
    </div>
  );
}

function Hint({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="m-auto max-w-xs py-12 text-center">
      <p className="font-serif text-xl">{title}</p>
      <p className="mt-2 text-balance text-muted">{children}</p>
    </div>
  );
}
