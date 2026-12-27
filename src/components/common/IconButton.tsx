import type { LucideIcon } from 'lucide-react';

export function IconButton(props: { icon: LucideIcon; label: string; onClick: () => void }) {
  const Icon = props.icon;
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      className="grid size-12 cursor-pointer place-items-center rounded-full hover:bg-surface"
    >
      <Icon aria-hidden size={22} strokeWidth={1.75} />
    </button>
  );
}
