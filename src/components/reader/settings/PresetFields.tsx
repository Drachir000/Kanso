import type { ReactNode } from 'react';
import type { TextProfile } from '@/core/typography';

const PROFILE_NAMES: Readonly<Record<TextProfile, string>> = {
  'epub:horizontal': 'Horizontal Books',
  'epub:vertical-rl': 'Vertical Japanese',
};

/** Settings that apply to all books of the same kind, with the name of that kind. */
export function PresetFields(props: {
  profile: TextProfile;
  /** For books whose pages have a fixed design. */
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <fieldset disabled={props.disabled} className="space-y-4 disabled:opacity-60">
      <legend className="mb-3 w-full text-xs text-muted">
        {props.disabled ? (
          'The pages of this book have a fixed design.'
        ) : (
          <>
            Saved for <strong className="text-ink">{PROFILE_NAMES[props.profile]}</strong>
          </>
        )}
      </legend>
      {props.children}
    </fieldset>
  );
}
