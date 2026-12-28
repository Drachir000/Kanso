/** Classes that several forms and dialogs share. */

export const FIELD =
  'block w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-base text-ink placeholder:text-muted';

const BUTTON =
  'min-h-12 cursor-pointer rounded-lg px-5 font-medium disabled:cursor-default disabled:opacity-50';
export const PLAIN_BUTTON = BUTTON;
export const OUTLINED_BUTTON = `${BUTTON} border border-line`;
/** What the page or dialog is there for. */
export const MAIN_BUTTON = `${BUTTON} bg-ink text-bg`;
/** Deletes something. */
export const DANGER_BUTTON = `${BUTTON} bg-accent text-bg`;

/** A small action in a row of several. */
export const SMALL_BUTTON =
  'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line px-3 text-sm font-medium hover:bg-surface disabled:cursor-default disabled:opacity-50';
