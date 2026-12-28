import type { Page } from '@playwright/test';
import type { ReadingLayout, ReadingPreferences } from '../../src/core/reading-mode';
import type * as Wrapper from '../../src/engines/epub/foliate-wrapper';

/*
 * Drives the engine directly, without the app around it. Runs against the dev server, where the
 * page can import single modules.
 */
export const WRAPPER_MODULE = '/src/engines/epub/foliate-wrapper.ts';

declare global {
  interface Window {
    reader: Wrapper.FoliateWrapper;
    events: Wrapper.RelocateEvent[];
    links: string[];
    layouts: ReadingLayout[];
    taps: number;
    preferences: ReadingPreferences;
    /** Set by the hostile test book if one of its scripts runs. */
    bookScriptRan?: string;
    /** Set by `holdChaptersWhileLoading`. */
    isLoadingChapter: () => boolean;
    finishLoading: () => void;
  }
}

/** Opens a book in an empty page of phone size and waits until it is on screen. */
export async function openBook(
  page: Page,
  bytes: Uint8Array,
  initialCfi?: string,
  options: {
    animatePageTurns?: boolean;
    preferences?: Partial<ReadingPreferences>;
    fraction?: number;
  } = {},
): Promise<void> {
  if (!page.url().endsWith('/manifest.webmanifest')) {
    // Any same-origin page without the app will do.
    await page.goto('/manifest.webmanifest');
  }
  await page.evaluate(
    async ([modulePath, encoded, cfi, { preferences, fraction, ...wrapperOptions }]) => {
      const { FoliateWrapper } = (await import(modulePath)) as typeof Wrapper;
      (window.reader as Wrapper.FoliateWrapper | undefined)?.destroy();
      document.documentElement.style.cssText = 'margin:0;height:100%';
      document.body.style.cssText = 'margin:0;height:100%';
      document.body.replaceChildren(document.createElement('div'));
      const host = document.body.firstElementChild as HTMLElement;
      host.style.cssText = 'width:100vw;height:100vh';
      window.reader = new FoliateWrapper(host, wrapperOptions);
      window.events = [];
      window.links = [];
      window.reader.onRelocate((event) => window.events.push(event));
      window.reader.onExternalLink((href) => window.links.push(href));
      window.layouts = [];
      window.reader.onLayout((layout) => window.layouts.push(layout));
      window.preferences = {
        flow: 'paginated',
        verticalFlow: 'paginated',
        writingMode: 'auto',
        ...preferences,
      };
      void window.reader.setPreferences(window.preferences);
      const file = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      await window.reader.open(file, 'book.epub', cfi, fraction);
    },
    [WRAPPER_MODULE, Buffer.from(bytes).toString('base64'), initialCfi, options] as const,
  );
}

export const events = (page: Page) => page.evaluate(() => window.events);

/** The position once the layout has settled, which may correct the first report slightly. */
export async function settledPosition(page: Page): Promise<Wrapper.RelocateEvent> {
  await page.waitForTimeout(150);
  const last = (await events(page)).at(-1);
  if (!last) throw new Error('The engine has not reported a position');
  return last;
}

/** A real touch. With `dragTo`, the finger moves there before it lifts. */
export async function touchTap(page: Page, x: number, y: number, dragTo = x): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: object[]) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: touchPoints as { x: number; y: number }[],
    });
  await send('touchStart', [{ x, y }]);
  if (dragTo !== x) await send('touchMove', [{ x: dragTo, y }]);
  await send('touchEnd', []);
  await client.detach();
}

/**
 * Holds every chapter in the state right after its iframe has switched documents: the new one
 * exists, but has no root element yet. Normally that lasts for microseconds, or for a few frames
 * on a busy machine. `finishLoading()` ends it.
 */
export async function holdChaptersWhileLoading(page: Page): Promise<void> {
  await page.goto('/manifest.webmanifest');
  await page.evaluate(() => {
    const emptyDocument = document.implementation.createDocument(null, null);
    const loading = new Map<HTMLIFrameElement, () => void>();
    const createElement = document.createElement.bind(document);
    document.createElement = (name: string) => {
      const element = createElement(name);
      if (element instanceof HTMLIFrameElement) {
        Object.defineProperty(element, 'contentDocument', {
          configurable: true,
          get: () => emptyDocument,
        });
        const hold = (event: Event) => {
          // Chromium also reports the blank page that every new iframe starts with.
          if (!element.src) return;
          element.removeEventListener('load', hold);
          event.stopImmediatePropagation();
          loading.set(element, () => {
            // Brings the real property back.
            Reflect.deleteProperty(element, 'contentDocument');
            element.dispatchEvent(new Event('load'));
          });
        };
        element.addEventListener('load', hold);
      }
      return element;
    };
    window.isLoadingChapter = () => loading.size > 0;
    window.finishLoading = () => {
      for (const finish of loading.values()) finish();
      loading.clear();
    };
  });
}

/** Counts object URLs that were created but not freed yet, in an empty page. */
export async function trackObjectUrls(page: Page): Promise<() => Promise<number>> {
  await page.goto('/manifest.webmanifest');
  return countNewObjectUrls(page);
}

/** Counts object URLs that the open page creates from now on and has not freed yet. */
export async function countNewObjectUrls(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const live = new Set<string>();
    const createObjectURL = URL.createObjectURL.bind(URL);
    const revokeObjectURL = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (object) => {
      const url = createObjectURL(object);
      live.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      live.delete(url);
      revokeObjectURL(url);
    };
    Object.assign(window, { liveUrls: live });
  });
  return () => page.evaluate(() => (window as unknown as { liveUrls: Set<string> }).liveUrls.size);
}

/** Changes the reading mode of the open book and waits until it is on screen again. */
export async function switchTo(page: Page, changes: Partial<ReadingPreferences>): Promise<void> {
  await page.evaluate(async (preferences) => {
    window.preferences = { ...window.preferences, ...preferences };
    await window.reader.setPreferences(window.preferences);
  }, changes);
}
