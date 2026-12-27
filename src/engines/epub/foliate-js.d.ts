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

  export interface FoliateSection {
    /** Unpacks the chapter and resolves to its object URL, or to nothing if it is missing. */
    load: () => unknown;
    /** Frees what `load` created. */
    unload?: () => void;
    /** The chapter without rendering it. */
    createDocument?: () => Promise<Document>;
    /** Size in the file. The share of a chapter in the whole book is based on it. */
    size?: number;
    /** `no` for parts outside of the reading order, such as notes that are only linked to. */
    linear?: string | null;
    /** Only for EPUB: turns an address in the chapter into a path in the archive. */
    resolveHref?: (href: string) => string;
  }

  /** What to show: a chapter, and a place in it as a share of its length or as a piece of text. */
  export interface FoliateTarget {
    index: number;
    anchor?: FoliateAnchor | ((doc: Document) => FoliateAnchor);
  }
  export type FoliateAnchor = number | Element | Range | null | undefined;

  export interface FoliateBook {
    /** Shapes vary by format and book: plain strings, objects or lists. */
    metadata?: Record<string, unknown>;
    dir?: string | null;
    toc?: FoliateTocItem[] | null;
    /** Chapters in reading order. */
    sections: FoliateSection[];
    rendition?: { layout?: string | null } | null;
    /** Only for EPUB. */
    resources?: { opf: Document };
    /** Only for EPUB: the text of any file in the book. */
    loadText?: (path: string) => Promise<string | null>;
    /** Only for EPUB: any file in the book, unpacked but otherwise unchanged. Null if missing. */
    loadBlob?: (path: string) => Promise<Blob> | null;
    /** Sends a `data` event with a changeable `detail` for every file that is unpacked. */
    transformTarget?: EventTarget;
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
    open(book: FoliateBook): void;
    goTo(target: FoliateTarget | Promise<FoliateTarget>): Promise<void>;
    next(): Promise<void>;
    prev(): Promise<void>;
    getContents(): { index: number; doc: Document }[];
    /** Missing on the renderer for fixed-layout books. */
    setStyles?: (css: string) => void;
    /** Only on the paginator: lays out the pages again, and counts them. */
    render?: () => void;
    destroy(): void;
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
    isFixedLayout: boolean;
    /** Uses the paginator unless another renderer is given. Fixed-layout books have their own. */
    open(book: FoliateBook, renderer?: FoliateRenderer): Promise<void>;
    init(options: { lastLocation?: string }): Promise<void>;
    close(): void;
    resolveNavigation(target: string | number): FoliateTarget | null | undefined;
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
