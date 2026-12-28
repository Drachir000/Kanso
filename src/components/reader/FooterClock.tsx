import { useEffect, useState } from 'react';
import { formatTime } from '@/core/date-format';
import { useSettingsStore } from '@/store/settings-store';

/** The time, behind whatever else is in the line below the page. Only if the reader wants it. */
export function FooterClock() {
  const isShown = useSettingsStore((state) => state.showFooterClock);
  return isShown ? <Clock /> : null;
}

const MINUTE_MS = 60_000;

function Clock() {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      timer = setTimeout(update, MINUTE_MS - (time % MINUTE_MS));
    };
    update();
    // Timers stand still while the app is in the background.
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  return (
    <>
      {' · '}
      <time>{formatTime(now)}</time>
    </>
  );
}
