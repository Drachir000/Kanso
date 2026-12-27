import { useEffect, useRef, type ReactNode } from 'react';

const PLACEMENT = {
  center:
    'bg-bg m-auto w-[min(26rem,calc(100vw-2rem))] max-h-[calc(100dvh-4rem)] rounded-2xl backdrop:bg-black/50',
  right:
    'bg-bg ml-auto h-dvh max-h-none w-[min(22rem,88vw)] border-l border-line backdrop:bg-black/50',
  /**
   * Along the bottom of a phone, or on the right of a wide window. The page stays visible, to see
   * changes. The height is fixed, so that content of different length does not move it around.
   */
  sheet:
    'bg-bg mx-auto mt-auto mb-0 h-[min(25rem,60dvh)] max-h-none w-full max-w-xl rounded-t-2xl border-t border-line shadow-[0_-8px_32px_rgb(0_0_0/0.18)] backdrop:bg-transparent lg:my-0 lg:mr-0 lg:ml-auto lg:h-dvh lg:w-[24rem] lg:rounded-none lg:border-t-0 lg:border-l lg:pt-safe-2',
  /** The content draws its own background, and may let the page shine through. */
  fullscreen:
    'm-0 h-full max-h-none w-full max-w-none bg-transparent outline-none backdrop:bg-transparent',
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
      className={`animate-[fade-in_150ms_both] overflow-hidden p-0 text-ink ${PLACEMENT[props.placement]}`}
    >
      {props.children}
    </dialog>
  );
}
