import { BookOpen, Check, Download as DownloadIcon, X } from 'lucide-react';
import { SMALL_BUTTON } from '@/components/common/styles';
import { Cover } from '@/components/library/BookCover';
import { formatFileSize } from '@/core/image-file';
import { loadServerCoverObjectUrl, type JellyfinBookItem } from '@/services/jellyfin-service';
import { useJellyfinStore, type Download } from '@/store/jellyfin-store';
import { useUiStore } from '@/store/ui-store';

const ACTION = `${SMALL_BUTTON} w-full justify-center`;

/** A book on a server, with the one thing that can be done with it. */
export function ServerBookCard(props: {
  serverId: string;
  item: JellyfinBookItem;
  /** Null if it is not on its way. */
  download: Download | null;
}) {
  const { serverId, item, download } = props;
  const { title, series, format, isPlayed } = item;
  return (
    <li className="flex flex-col">
      <Cover
        key={item.coverTag}
        title={title}
        author={series?.name ?? ''}
        load={(signal) => loadServerCoverObjectUrl(serverId, item, signal)}
      />
      <h2 className="mt-2 line-clamp-2 font-serif leading-snug break-words">{title}</h2>
      {series && (
        <p className="truncate text-sm text-muted">
          {series.name}
          {series.index !== null && `, volume ${series.index}`}
        </p>
      )}
      <p className="mb-2 flex items-center gap-2 text-xs text-muted">
        {format !== '' && <span>{format.toUpperCase()}</span>}
        {isPlayed && (
          <span className="flex items-center gap-1">
            <Check aria-hidden size={14} />
            Finished
          </span>
        )}
      </p>
      <div className="mt-auto">
        <Action item={item} download={download} />
      </div>
    </li>
  );
}

function Action({ item, download }: { item: JellyfinBookItem; download: Download | null }) {
  const startDownload = useJellyfinStore((state) => state.download);
  const openPage = useUiStore((state) => state.openPage);
  const { title, localBookId, isSupported, format } = item;
  if (download) return <Progress item={item} download={download} />;
  if (localBookId !== null) {
    return (
      <button
        type="button"
        aria-label={`Open ${title}`}
        onClick={() => openPage({ page: 'reader', bookId: localBookId })}
        className={ACTION}
      >
        <BookOpen aria-hidden size={18} strokeWidth={1.75} />
        Open
      </button>
    );
  }
  if (!isSupported) {
    return <p className="text-sm text-muted">Kanso can’t open {format.toUpperCase()} files.</p>;
  }
  return (
    <button
      type="button"
      aria-label={`Download ${title}`}
      onClick={() => void startDownload(item)}
      className={ACTION}
    >
      <DownloadIcon aria-hidden size={18} strokeWidth={1.75} />
      Download
    </button>
  );
}

function describeDownload(download: Download): string {
  switch (download.phase) {
    case 'waiting':
      return 'Waiting…';
    case 'adding':
      return 'Adding…';
    case 'downloading': {
      const { received, total } = download;
      if (received === 0) return 'Downloading…';
      if (total === null) return formatFileSize(received);
      return `${formatFileSize(received)} of ${formatFileSize(total)}`;
    }
  }
}

function Progress({ item, download }: { item: JellyfinBookItem; download: Download }) {
  const cancelDownload = useJellyfinStore((state) => state.cancelDownload);
  const isDownloading = download.phase === 'downloading';
  const fraction = isDownloading && download.total ? download.received / download.total : null;
  return (
    <div>
      <progress
        aria-label={`Download of ${item.title}`}
        {...(fraction !== null && { value: fraction })}
        className="block h-1 w-full"
      />
      <p className="my-1.5 truncate text-xs text-muted tabular-nums">
        {describeDownload(download)}
      </p>
      <button
        type="button"
        aria-label={`Cancel download of ${item.title}`}
        // It is on the device already, and becomes a book in a moment.
        disabled={download.phase === 'adding'}
        onClick={() => cancelDownload(item.id)}
        className={ACTION}
      >
        <X aria-hidden size={18} strokeWidth={1.75} />
        Cancel
      </button>
    </div>
  );
}
