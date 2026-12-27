import type { ImageFile } from '@/core/image-file';
import { planPreload, type VisiblePages } from '@/core/preload-window';
import type { ComicArchive } from './comic-archive';
import { decodeForDisplay, type DisplayImage } from './image-decoder';

export type PageState =
  | { readonly status: 'ready'; readonly image: DisplayImage }
  /** Damaged, or of a kind that the browser cannot show. */
  | { readonly status: 'failed' };

/** Everything that is in memory, by page index. A new map after every change. */
export type LivePages = ReadonlyMap<number, PageState>;

type PageSource = Pick<ComicArchive, 'getManifest' | 'extractRawPage' | 'close'>;

/**
 * Keeps the pages around the current one ready and gives back all others, so that a comic of any
 * length needs the same memory. How many that are is decided by `planPreload()`.
 *
 * Loads one page at a time and only then decides on the next one. So jumping through a whole comic
 * never piles up work for pages that nobody will see, and the limit also holds for the moment in
 * which a page arrives that is no longer wanted.
 */
export class ComicPreloader {
  private pages: LivePages = new Map();
  /** The most urgent page first. */
  private wanted: readonly number[] = [];
  private isLoading = false;
  private isDestroyed = false;

  /** `onChange` may show the pages until it is called again. */
  constructor(
    private readonly archive: PageSource,
    private readonly onChange: (pages: LivePages) => void,
    private readonly decode: typeof decodeForDisplay = decodeForDisplay,
  ) {}

  /** Has to be called whenever other pages come onto the screen. */
  show(visible: VisiblePages, options: { isTwoUp?: boolean } = {}): void {
    if (this.isDestroyed) return;
    const pageCount = this.archive.getManifest().pages.length;
    const { wanted, evict } = planPreload(visible, pageCount, this.pages.keys(), options);
    this.wanted = wanted;
    this.evict(evict);
    void this.loadWanted();
  }

  /**
   * The original from the archive. What is on the screen may be a smaller copy, which must never
   * be exported.
   */
  getRawPageForLightbox(index: number): Promise<ImageFile> {
    return this.archive.extractRawPage(index);
  }

  /** Gives back all memory. Nothing can be loaded afterwards. */
  destroy(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    this.wanted = [];
    this.evict([...this.pages.keys()]);
    this.archive
      .close()
      .catch((error: unknown) => console.error('Could not close the comic', error));
  }

  private async loadWanted(): Promise<void> {
    if (this.isLoading) return;
    this.isLoading = true;
    for (;;) {
      const next = this.wanted.find((page) => !this.pages.has(page));
      if (next === undefined) break;
      await this.load(next);
    }
    this.isLoading = false;
  }

  /** Never rejects. Leaves no trace if the page is no longer wanted at the end. */
  private async load(index: number): Promise<void> {
    const isWanted = () => this.wanted.includes(index);
    try {
      const original = await this.archive.extractRawPage(index);
      if (!isWanted()) return;
      const image = await this.decode(original, { allowColumns: true });
      if (isWanted()) this.add(index, { status: 'ready', image });
      else URL.revokeObjectURL(image.displayUrl);
    } catch (error) {
      if (!isWanted()) return;
      console.info(`Page ${index + 1} cannot be shown`, error);
      this.add(index, { status: 'failed' });
    }
  }

  private add(index: number, page: PageState): void {
    this.publish(new Map(this.pages).set(index, page));
  }

  private evict(indices: readonly number[]): void {
    if (indices.length === 0) return;
    const evicted = indices.map((index) => this.pages.get(index));
    // First take the pages off the screen, then their images away.
    this.publish(new Map([...this.pages].filter(([index]) => !indices.includes(index))));
    for (const page of evicted) {
      if (page?.status === 'ready') URL.revokeObjectURL(page.image.displayUrl);
    }
  }

  private publish(pages: LivePages): void {
    this.pages = pages;
    this.onChange(pages);
  }
}
