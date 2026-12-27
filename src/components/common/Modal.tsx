import { useEffect, useRef, type ReactNode } from 'react';

const PLACEMENT = {
  center: 'm-auto w-[min(26rem,calc(100vw-2rem))] max-h-[calc(100dvh-4rem)] rounded-2xl',
  right: 'ml-auto h-dvh max-h-none w-[min(22rem,88vw)] border-l border-line',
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
      className={`animate-[fade-in_150ms_both] overflow-hidden bg-bg p-0 text-ink backdrop:bg-black/50 ${PLACEMENT[props.placement]}`}
    >
      {props.children}
    </dialog>
  );
}
