/** Message contract between `indexer-client.ts` and `indexer.worker.ts`. */
export type IndexerCommand =
  /** One worker reads one book. */
  { type: 'openBook'; bytes: Uint8Array } | { type: 'readChapter'; chapterIndex: number };

export type IndexerRequest = IndexerCommand & { id: number };

export type IndexerResponse =
  { id: number; ok: true; value: unknown } | { id: number; ok: false; message: string };

/** The answer to `openBook`. */
export interface OpenedBook {
  chapterCount: number;
}

/** The answer to `readChapter` is a list of these in reading order. */
export interface IndexedParagraph {
  /** Counted from 0. Some numbers are missing if a part of the chapter is not for the search. */
  paragraphIndex: number;
  /** Characters from the start of the chapter, as described in `chapter-text.ts`. */
  charOffset: number;
  chapterTitle: string;
  locationCfi: string;
  text: string;
}
