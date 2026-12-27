import type { FoliateBook } from 'foliate-js/view.js';

/**
 * Makes it safe to load several chapters of a book, and the same one twice.
 *
 * foliate-js counts who uses which file. The count goes wrong when two chapters that share a style
 * sheet or an image are unpacked at once, and also when a chapter is loaded again before it was
 * freed. Images would disappear, or never be freed. So all unpacking and freeing waits in one line
 * here, and a chapter is freed when nobody uses it any more.
 *
 * Returns a function that ends all loading and resolves when no file is being unpacked any more.
 */
export function manageChapterLoading(book: FoliateBook): () => Promise<unknown> {
  let ended = false;
  let line: Promise<unknown> = Promise.resolve();
  const inLine = <T>(step: () => T | Promise<T>): Promise<T | undefined> => {
    const done = line.then(() => (ended ? undefined : step()));
    line = done.catch(() => undefined);
    return done;
  };

  for (const section of book.sections) {
    const load = section.load.bind(section);
    const unload = section.unload?.bind(section);
    let url: Promise<unknown> | null = null;
    let users = 0;

    section.load = async () => {
      users += 1;
      url ??= inLine(load);
      const result = await url;
      // A page turn that was still moving when the book was closed asks for the next chapter.
      // Nobody would show it, so the request stays unanswered.
      return ended ? new Promise(() => undefined) : result;
    };
    section.unload = () => {
      if (users === 0) return;
      users -= 1;
      if (users > 0) return;
      url = null;
      void inLine(() => unload?.());
    };
  }

  return () => {
    ended = true;
    return line;
  };
}

/** A style sheet that imports itself comes as a blob, which foliate-js itself cannot handle. */
type Unpacked = string | Blob;

/**
 * Rewrites style sheets while they are unpacked. The iframe of a chapter is much larger than the
 * screen, so lengths that refer to the size of the window have to be converted.
 */
export function adaptStyleSheets(book: FoliateBook): void {
  book.transformTarget?.addEventListener('data', (event) => {
    const { detail } = event as CustomEvent<{ type: string; data: Unpacked | Promise<Unpacked> }>;
    if (detail.type !== 'text/css') return;
    const { innerWidth, innerHeight } = window;
    const toPixels = (share: string, size: number) => `${(parseFloat(share) * size) / 100}px`;
    detail.data = Promise.resolve(detail.data).then(async (data) => {
      const css = typeof data === 'string' ? data : await data.text();
      return css
        .replace(/(?<=[{\s;])-epub-/gi, '')
        .replace(/(\d*\.?\d+)vw/gi, (_, share: string) => toPixels(share, innerWidth))
        .replace(/(\d*\.?\d+)vh/gi, (_, share: string) => toPixels(share, innerHeight));
    });
  });
}
