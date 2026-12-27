import type { ReactNode } from 'react';
import { SafeAreaFrame } from './SafeAreaFrame';

/** Full-page message for problems that keep the app or a page from working. */
export function MessageScreen(props: {
  title: string;
  children: ReactNode;
  action: { label: string; onClick: () => void };
  detail?: string;
}) {
  return (
    <SafeAreaFrame>
      <div role="alert" className="m-auto flex max-w-sm flex-col items-start gap-4">
        <h1 className="font-serif text-2xl text-balance">{props.title}</h1>
        <p className="text-muted">{props.children}</p>
        <button
          type="button"
          onClick={props.action.onClick}
          className="min-h-12 cursor-pointer rounded-lg bg-ink px-5 font-medium text-bg"
        >
          {props.action.label}
        </button>
        {props.detail && (
          <details className="text-sm text-muted">
            <summary className="cursor-pointer py-2">Error details</summary>
            <p className="break-words select-text">{props.detail}</p>
          </details>
        )}
      </div>
    </SafeAreaFrame>
  );
}
