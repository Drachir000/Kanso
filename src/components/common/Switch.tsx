/** Turns something on or off. */
export function Switch(props: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 text-sm font-medium">
      {props.label}
      <input
        type="checkbox"
        role="switch"
        checked={props.checked}
        onChange={(event) => props.onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="h-7 w-12 shrink-0 rounded-full border border-line bg-surface p-0.5 outline-offset-2 outline-accent transition-colors peer-checked:bg-accent peer-focus-visible:outline-2 motion-reduce:transition-none peer-checked:[&>span]:translate-x-5 peer-checked:[&>span]:bg-bg"
      >
        <span className="block size-5.5 rounded-full bg-muted transition-transform motion-reduce:transition-none" />
      </span>
    </label>
  );
}
