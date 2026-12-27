import { useEffect, useRef } from 'react';
import { buildBookStyles } from '@/engines/epub/style-injector';
import { useReaderStore } from '@/store/reader-store';

/**
 * The area with the pages of the book. Its padding keeps text clear of the camera cutout and of
 * the footer line. It must not depend on whether the controls or Android's system bars are
 * visible, because every change of size moves the text to other pages.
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
      styles: buildBookStyles(readThemeColors()),
      animatePageTurns: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
  }, [openBook, bookId]);

  return (
    <div ref={host} data-cfi={cfi} className="absolute inset-0 pt-safe-6 pb-safe-12 px-safe-0" />
  );
}

/** Pages are separate documents and cannot use the app's CSS variables. */
function readThemeColors() {
  const style = getComputedStyle(document.documentElement);
  return {
    background: style.getPropertyValue('--kanso-bg'),
    text: style.getPropertyValue('--kanso-text'),
    link: style.getPropertyValue('--kanso-accent'),
    isDark: style.colorScheme === 'dark',
  };
}
