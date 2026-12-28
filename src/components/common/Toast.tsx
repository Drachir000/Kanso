import { useEffect } from 'react';
import { useLibraryStore } from '@/store/library-store';
import { sectionOf, useUiStore } from '@/store/ui-store';

const VISIBLE_MS = 6000;
const BUBBLE =
  'pointer-events-auto max-w-md rounded-lg bg-ink px-5 py-3.5 text-left text-sm break-words text-bg shadow-lg';

/** Short feedback at the bottom of the screen. Goes away by itself or when tapped. */
export function Toast() {
  const toast = useUiStore((state) => state.toast);
  const dismiss = useUiStore((state) => state.dismissToast);
  // The button to return from a jump is at the bottom, too.
  const isRaised = useUiStore((state) => state.returnStack.length > 0);
  const isAboveNav = useUiStore((state) => sectionOf(state.route) !== null);
  const activity = useLibraryStore((state) => state.activity);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(dismiss, VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [toast, dismiss]);

  return (
    // The container always exists, because screen readers only announce changes inside of it.
    <div
      role="status"
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-safe-4 ${isAboveNav ? 'pb-above-nav md:pb-safe-6' : isRaised ? 'pb-safe-20' : 'pb-safe-6'}`}
    >
      {activity !== null ? (
        // Most of them finish before this fades in.
        <p className={`${BUBBLE} animate-[fade-in_150ms_400ms_both]`}>{activity}</p>
      ) : (
        toast && (
          <div
            key={toast.id}
            className={`${BUBBLE} flex animate-[fade-in_150ms_both] items-center gap-5`}
          >
            <button type="button" onClick={dismiss} className="cursor-pointer text-left">
              {toast.message}
            </button>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  dismiss();
                  toast.action?.run();
                }}
                className="-my-3.5 -mr-5 min-h-12 shrink-0 cursor-pointer px-5 font-semibold underline underline-offset-4"
              >
                {toast.action.label}
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
}
