import { useEffect, useRef } from 'react';
import { useReaderStore } from '@/store/reader-store';

/**
 * The area with the pages of the book. Its padding keeps text clear of the camera cutout and of
 * the footer line, and the margins that the reader chose are added to it. It must not depend on
 * whether the controls or Android's system bars are visible, because every change of size moves the
 * text to other pages.
 */
export function EpubViewport({ bookId }: { bookId: string }) {
  const host = useRef<HTMLDivElement>(null);
  const openBook = useReaderStore((state) => state.openBook);
  const cfi = useReaderStore((state) => state.position?.cfi);

  useEffect(() => {
    if (!host.current) return;
    return openBook({
      bookId,
      host: host.current,
      animatePageTurns: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
  }, [openBook, bookId]);

  return (
    <div ref={host} data-cfi={cfi} className="absolute inset-0 pt-safe-0 pb-safe-12 px-safe-0" />
  );
}
