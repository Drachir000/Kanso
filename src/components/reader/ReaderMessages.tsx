import { MessageScreen } from '@/components/common/MessageScreen';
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

export function ReaderProblem({ missing, problem }: { missing: boolean; problem: string | null }) {
  const goBack = useUiStore((state) => state.goBack);
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <MessageScreen
        title={missing ? 'This book isn’t in your library' : 'This book can’t be opened'}
        action={{ label: 'Back to library', onClick: goBack }}
        {...(problem !== null && { detail: problem })}
      >
        {missing
          ? 'It may have been removed. You can import it again from the library.'
          : 'Its file may be damaged. Your place in the book is kept.'}
      </MessageScreen>
    </div>
  );
}
