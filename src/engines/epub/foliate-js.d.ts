/**
 * Types for the small part of foliate-js that Kanso uses. The library ships none and its API is
 * not stable, so check this file whenever the pinned commit changes.
 */
declare module 'foliate-js/view.js' {
  export interface FoliateTocItem {
    /** Assigned in reading order when the view opens the book. */
    id: number;
    label?: string | null;
    href?: string | null;
    subitems?: FoliateTocItem[] | null;
  }

  export interface FoliateBook {
    /** Shapes vary by format and book: plain strings, objects or lists. */
    metadata?: Record<string, unknown>;
    dir?: string | null;
    toc?: FoliateTocItem[] | null;
    /** Chapters in reading order. `load` unpacks one and resolves to its object URL. */
    sections: { load: () => unknown }[];
    /** Only for EPUB. */
    resources?: { opf: Document };
    getCover?: () => Promise<Blob | null>;
    destroy?: () => void;
  }

  export interface FoliateRelocateDetail {
    /** `anchor` means that the layout changed while the reader stayed in place. */
    reason: string | null;
    index: number;
    /** Position within the current section, 0..1. */
    fraction: number;
  }

  export interface FoliateRenderer extends HTMLElement {
    getContents(): { doc: Document }[];
    /** Missing on the renderer for fixed-layout books. */
    setStyles?: (css: string) => void;
  }

  export interface FoliateLocation {
    cfi: string;
    /** End of the visible page within the whole book, 0..1. */
    fraction?: number;
    tocItem?: FoliateTocItem | null;
  }

  export class View extends HTMLElement {
    book: FoliateBook;
    /** Available once `open()` has resolved. */
    renderer: FoliateRenderer;
    lastLocation?: FoliateLocation | null;
    open(book: FoliateBook): Promise<void>;
    init(options: { lastLocation?: string }): Promise<void>;
    close(): void;
    resolveNavigation(target: string | number): { index: number } | null | undefined;
    goTo(target: string | number): Promise<unknown>;
    goToFraction(fraction: number): Promise<void>;
    prev(): Promise<void>;
    next(): Promise<void>;
  }

  export function makeBook(file: File): Promise<FoliateBook>;

  global {
    interface HTMLElementTagNameMap {
      'foliate-view': View;
    }
  }
}
