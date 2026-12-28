import { useId, type ReactNode } from 'react';

/** Something to fill in, with its name above and maybe an explanation below. */
export function Field(props: {
  label: string;
  hint?: string | undefined;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-medium">
        {props.label}
      </label>
      {props.children(id)}
      {props.hint && <p className="mt-2 text-xs text-muted">{props.hint}</p>}
    </div>
  );
}
