import { useEffect, useRef, useState } from 'react';
import { onAppHidden } from '@/services/system-service';

/**
 * Text that is being typed. It is saved when its field closes, no matter how, and when the app
 * leaves the screen, which it may not come back from. `save` has to ignore text without changes.
 * The last value saves at once.
 */
export function useDraft(
  saved: string,
  save: (text: string) => void,
): [draft: string, setDraft: (text: string) => void, saveNow: () => void] {
  const [draft, setDraft] = useState(saved);
  const latest = useRef({ draft, save });
  useEffect(() => {
    latest.current = { draft, save };
  });

  useEffect(() => {
    const saveNow = () => latest.current.save(latest.current.draft);
    const listening = onAppHidden(saveNow);
    return () => {
      saveNow();
      void listening.then((stop) => stop());
    };
  }, []);

  return [draft, setDraft, () => save(draft)];
}
