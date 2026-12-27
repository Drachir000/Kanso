import { useEffect } from 'react';
import { setImmersiveReading } from '@/services/system-service';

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
