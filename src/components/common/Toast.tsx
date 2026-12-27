import { useEffect } from 'react';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';

const VISIBLE_MS = 6000;
const BUBBLE =
  'pointer-events-auto max-w-md rounded-lg bg-ink px-5 py-3.5 text-left text-sm break-words text-bg shadow-lg';

/** Short feedback at the bottom of the screen. Goes away by itself or when tapped. */
export function Toast() {
  const toast = useUiStore((state) => state.toast);
  const dismiss = useUiStore((state) => state.dismissToast);
  const isImporting = useLibraryStore((state) => state.isImporting);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(dismiss, VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [toast, dismiss]);

  return (
    // The container always exists, because screen readers only announce changes inside of it.
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center pb-safe-6 px-safe-4"
    >
      {isImporting ? (
        // Most imports finish before this fades in.
        <p className={`${BUBBLE} animate-[fade-in_150ms_400ms_both]`}>Adding books…</p>
      ) : (
        toast && (
          <button
            key={toast.id}
            type="button"
            onClick={dismiss}
            className={`${BUBBLE} animate-[fade-in_150ms_both] cursor-pointer`}
          >
            {toast.message}
          </button>
        )
      )}
    </div>
  );
}
