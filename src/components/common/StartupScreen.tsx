import type { StartupFailure, StartupFailureReason } from '@/services/app-startup';
import { MessageScreen } from './MessageScreen';

const FAILURE_TEXT: Readonly<Record<StartupFailureReason, { title: string; body: string }>> = {
  'in-use': {
    title: 'Kanso is open in another tab',
    body: 'Your library can only be open in one place at a time. Close the other tab, then try again.',
  },
  'newer-version': {
    title: 'This library needs a newer Kanso',
    body: 'It was last opened with a newer version of the app. Update Kanso to continue.',
  },
  'open-failed': {
    title: 'Kanso couldn’t open your library',
    body: 'Try again. If that doesn’t help, close Kanso completely and reopen it.',
  },
};

export function StartupLoading() {
  return (
    <div role="status" className="grid min-h-dvh place-items-center bg-bg text-muted">
      {/* Startup usually takes a fraction of a second. The delay avoids a flash of text. */}
      <p className="animate-[fade-in_200ms_600ms_both]">Opening your library…</p>
    </div>
  );
}

export function StartupError({ failure }: { failure: StartupFailure }) {
  const { title, body } = FAILURE_TEXT[failure.reason];
  return (
    <MessageScreen
      title={title}
      action={{ label: 'Try again', onClick: () => window.location.reload() }}
      {...(failure.reason === 'open-failed' && { detail: failure.detail })}
    >
      {body}
    </MessageScreen>
  );
}
