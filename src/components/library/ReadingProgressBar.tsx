import { formatPercent } from '@/core/reading-progress';

export function ReadingProgressBar({ percent }: { percent: number }) {
  return (
    <span className="flex items-center gap-3 text-sm text-muted">
      <span aria-hidden className="h-1 grow overflow-hidden rounded-full bg-line">
        <span className="block h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
      </span>
      <span className="tabular-nums">{formatPercent(percent)}</span>
    </span>
  );
}
