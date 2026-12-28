import { useEffect, type RefObject } from 'react';
import { setImmersiveReading, setSelectionToolbar } from '@/services/system-service';

/** Hides Android's system bars while reading and brings them back with the controls. */
export function useImmersiveMode(enabled: boolean): void {
  useEffect(() => {
    const report = (error: unknown) => console.error('Could not change the system bars', error);
    setImmersiveReading(enabled).catch(report);
  }, [enabled]);

  useEffect(
    () => () => {
      setImmersiveReading(false).catch((error: unknown) =>
        console.error('Could not restore the system bars', error),
      );
    },
    [],
  );
}

/** Keys work no matter which part of the page has the focus. */
export function useReaderKeys(onKey: (event: KeyboardEvent) => void): void {
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey]);
}

const TEXT_FIELD = 'textarea, input[type=text]';
const isTyping = () => document.activeElement?.matches(TEXT_FIELD) ?? false;

/** Selected text has a menu of the app. Only text fields need the one of Android, to paste. */
export function useOwnSelectionMenu(): void {
  useEffect(() => {
    const show = (enabled: boolean) => {
      setSelectionToolbar(enabled).catch((error: unknown) =>
        console.error('Could not change the menu for selected text', error),
      );
    };
    const update = () => show(isTyping());
    update();
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
      show(true);
    };
  }, []);
}

/** Longer than a keyboard needs to slide away. */
const KEYBOARD_MS = 1000;

/**
 * The keyboard of a phone makes the window shorter. The reader keeps its height meanwhile, or all
 * text would move to other pages, and back again afterwards. Menus next to the text use the
 * window instead, so the keyboard never covers them.
 */
export function useSteadyHeight(reader: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let width = window.innerWidth;
    let height = window.innerHeight;
    let isHeld = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const hold = (held: boolean) => {
      isHeld = held;
      if (reader.current) reader.current.style.height = held ? `${height}px` : '';
      if (!held) ({ innerWidth: width, innerHeight: height } = window);
    };
    const onResize = () => {
      const isShorter = window.innerWidth === width && window.innerHeight < height;
      hold(isShorter && (isHeld || isTyping()));
    };
    const onFocusOut = () => {
      clearTimeout(timer);
      // The window may really have become smaller.
      timer = setTimeout(() => isHeld && !isTyping() && hold(false), KEYBOARD_MS);
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, [reader]);
}
