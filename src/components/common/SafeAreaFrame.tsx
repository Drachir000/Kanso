import type { ReactNode } from 'react';

/** Page frame that keeps the header and content clear of cutouts and system bars. */
export function SafeAreaFrame({ header, children }: { header?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink">
      {header && (
        <header className="sticky top-0 z-10 bg-bg pt-safe-2">
          <div className="mx-auto flex h-14 max-w-3xl px-safe-4 items-center gap-1 [&>button:first-child]:-ml-3 [&>button:last-child]:-mr-3">
            {header}
          </div>
        </header>
      )}
      <main
        className={`mx-auto flex w-full max-w-3xl grow flex-col pb-safe-6 px-safe-4 ${header ? '' : 'pt-safe-6'}`}
      >
        {children}
      </main>
    </div>
  );
}
