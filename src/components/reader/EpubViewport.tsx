import { useEffect, useRef } from 'react';
import { buildBookStyles } from '@/engines/epub/style-injector';
import { useReaderStore } from '@/store/reader-store';
import { useSettingsStore } from '@/store/settings-store';

/**
 * The area with the pages of the book. Its padding keeps text clear of the camera cutout and of
 * the footer line. It must not depend on whether the controls or Android's system bars are
 * visible, because every change of size moves the text to other pages.
 */
export function EpubViewport({ bookId }: { bookId: string }) {
  const host = useRef<HTMLDivElement>(null);
  const openBook = useReaderStore((state) => state.openBook);
  const restyle = useReaderStore((state) => state.restyle);
  const cfi = useReaderStore((state) => state.position?.cfi);
  const furigana = useSettingsStore((state) => state.furigana);

  useEffect(() => {
    if (!host.current) return;
    return openBook({
      bookId,
      host: host.current,
      styles: buildBookStyles(readThemeColors(), useSettingsStore.getState().furigana),
      animatePageTurns: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
  }, [openBook, bookId]);

  // Changes the open book in place. Does nothing right after opening, which used the same styles.
  useEffect(() => restyle(buildBookStyles(readThemeColors(), furigana)), [restyle, furigana]);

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
    furiganaDim: style.getPropertyValue('--kanso-furigana-dim'),
    isDark: style.colorScheme === 'dark',
  };
}
