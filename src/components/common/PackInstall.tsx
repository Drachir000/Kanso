import { Download, X } from 'lucide-react';
import { downloadSizeOf, type CatalogPack } from '@/core/dictionary-catalog';
import { formatFileSize } from '@/core/image-file';
import type { InstallProgress } from '@/services/dictionary-service';
import { usePackStore } from '@/store/pack-store';
import { SMALL_BUTTON } from './styles';

/** Installs a dictionary with one tap, and shows how far that is. */
export function PackInstall(props: {
  pack: CatalogPack;
  /** Text of the button. The size of the download is added to it. */
  label: string;
  /** What screen readers say, if the text alone is not enough. */
  description?: string;
}) {
  const { pack, label, description } = props;
  const { packs, installation, installProblem, install, cancelInstallation } = usePackStore();
  // For a moment, there is a dictionary but no answer from it yet.
  if (packs?.some(({ id }) => id === pack.id)) return null;
  if (installation?.packId === pack.id) {
    return <Progress progress={installation.progress} onCancel={cancelInstallation} />;
  }
  const problem = installProblem?.packId === pack.id ? installProblem.message : null;
  return (
    <div className="mt-3">
      {problem !== null && (
        <p role="alert" className="mb-2 text-sm text-accent">
          {problem}
        </p>
      )}
      <button
        type="button"
        aria-label={description}
        disabled={installation !== null}
        onClick={() => void install(pack.id)}
        className={SMALL_BUTTON}
      >
        <Download aria-hidden size={18} strokeWidth={1.75} className="shrink-0" />
        {label} ({formatFileSize(downloadSizeOf(pack))})
      </button>
    </div>
  );
}

function Progress({ progress, onCancel }: { progress: InstallProgress; onCancel: () => void }) {
  const { phase, fraction } = progress;
  const text = phase === 'downloading' ? 'Downloading…' : 'Preparing dictionary…';
  return (
    <div className="mt-3 flex items-center gap-3">
      <div className="min-w-0 grow text-sm text-muted">
        <progress
          aria-label={text}
          {...(fraction !== null && { value: fraction })}
          className="block h-1 w-full"
        />
        <p role="status" className="mt-1.5">
          {text}
        </p>
      </div>
      <button type="button" onClick={onCancel} className={`shrink-0 ${SMALL_BUTTON}`}>
        <X aria-hidden size={18} strokeWidth={1.75} />
        Cancel
      </button>
    </div>
  );
}
