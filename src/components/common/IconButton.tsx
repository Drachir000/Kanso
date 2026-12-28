import type { LucideIcon } from 'lucide-react';

export function IconButton(props: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Fills the icon, to show that something is there already. */
  isFilled?: boolean;
}) {
  const Icon = props.icon;
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      disabled={props.disabled}
      className="grid size-12 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-surface disabled:cursor-default disabled:opacity-50"
    >
      <Icon
        aria-hidden
        size={22}
        strokeWidth={1.75}
        className={props.isFilled ? 'fill-accent text-accent' : undefined}
      />
    </button>
  );
}
