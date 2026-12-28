import { MessageScreen } from '@/components/common/MessageScreen';
import type { FileProblem } from '@/services/library-service';
import { useUiStore } from '@/store/ui-store';

/** Only appears if opening takes long enough to wonder about it. */
export function OpeningMessage() {
  return (
    <p
      role="status"
      className="absolute inset-0 grid animate-[fade-in_200ms_600ms_both] place-items-center text-muted"
    >
      Opening the book…
    </p>
  );
}

type Problem = 'unknown-book' | 'unreadable' | FileProblem;

const PROBLEM_TEXT: Readonly<Record<Problem, { title: string; body: string }>> = {
  'unknown-book': {
    title: 'This book isn’t in your library',
    body: 'It may have been removed. You can import it again from the library.',
  },
  unreadable: {
    title: 'This book can’t be opened',
    body: 'Its file may be damaged. Your place in the book is kept.',
  },
  missing: {
    title: 'The file of this book is gone',
    body: 'It was moved, renamed or deleted. Put it back, or add it again from its new place. Your place in the book and your notes are kept.',
  },
  'no-access': {
    title: 'Kanso can’t get to the file of this book',
    body: 'Android no longer lets Kanso read it. Allow access again in the Explorer. Your place in the book and your notes are kept.',
  },
};

export function ReaderProblem({ kind, detail }: { kind: Problem; detail: string | null }) {
  const goBack = useUiStore((state) => state.goBack);
  const { title, body } = PROBLEM_TEXT[kind];
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <MessageScreen
        title={title}
        action={{ label: 'Back to library', onClick: goBack }}
        // For the others, everything has been said.
        {...(kind === 'unreadable' && detail !== null && { detail })}
      >
        {body}
      </MessageScreen>
    </div>
  );
}
