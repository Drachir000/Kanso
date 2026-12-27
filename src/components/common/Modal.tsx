import { useEffect, useRef, type ReactNode } from 'react';

const PLACEMENT = {
  center:
    'm-auto w-[min(26rem,calc(100vw-2rem))] max-h-[calc(100dvh-4rem)] rounded-2xl backdrop:bg-black/50',
  right: 'ml-auto h-dvh max-h-none w-[min(22rem,88vw)] border-l border-line backdrop:bg-black/50',
  /** Below the buttons at the top right of a page. The page stays visible, to see changes. */
  popover:
    'mt-[calc(max(env(safe-area-inset-top),0.5rem)+3.5rem)] mr-[max(0.5rem,env(safe-area-inset-right),calc(50vw-24rem))] ml-auto w-[min(22rem,calc(100vw-1rem))] max-h-[calc(100dvh-5.5rem-env(safe-area-inset-bottom))] rounded-2xl border border-line shadow-xl backdrop:bg-transparent',
} as const;

/**
 * Covers the page until closed with Escape, a tap outside, or Back. Uses the browser's own
 * dialog, which keeps the focus inside and returns it afterwards.
 */
export function Modal(props: {
  label: string;
  placement: keyof typeof PLACEMENT;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label={props.label}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      // Browsers may close a dialog without asking. By the time this runs in development, React's
      // double mount has already opened it again.
      onClose={(event) => {
        if (!event.currentTarget.open) props.onClose();
      }}
      // The content covers the whole dialog, so only the backdrop can be the target itself.
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
      className={`animate-[fade-in_150ms_both] overflow-hidden bg-bg p-0 text-ink ${PLACEMENT[props.placement]}`}
    >
      {props.children}
    </dialog>
  );
}
