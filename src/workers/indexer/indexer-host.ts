import { readEpubChapters, type EpubChapter } from '@/core/epub-package';
import { decodeXml } from '@/core/markup-tokens';
import { readPackedData, readZipDirectory } from '@/core/zip-directory';
import { canUnpack, unpack } from '@/workers/archive/unpack';
import type {
  IndexedParagraph,
  IndexerCommand,
  IndexerRequest,
  IndexerResponse,
  OpenedBook,
} from '@/workers/indexer-messages';
import { readChapter } from './chapter-reader';

/** Everything that `indexer.worker.ts` does, apart from sending messages. */
export class IndexerHost {
  private chapters: EpubChapter[] = [];
  private readText: (path: string) => string | null = () => null;

  answer(request: IndexerRequest): IndexerResponse {
    const { id } = request;
    try {
      return { id, ok: true, value: this.handle(request) };
    } catch (error) {
      return { id, ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  private handle(command: IndexerCommand): OpenedBook | IndexedParagraph[] {
    switch (command.type) {
      case 'openBook':
        return this.openBook(command.bytes);
      case 'readChapter':
        return this.readChapter(command.chapterIndex);
    }
  }

  private openBook(bytes: Uint8Array): OpenedBook {
    const files = new Map(readZipDirectory(bytes)?.map((entry) => [entry.path, entry]));
    this.readText = (path) => {
      const entry = files.get(path);
      const packed = entry && canUnpack(entry) ? readPackedData(bytes, entry) : null;
      return entry && packed ? decodeXml(unpack(packed, entry)) : null;
    };
    const chapters = readEpubChapters(this.readText);
    if (!chapters) throw new Error('The file is no EPUB');
    this.chapters = chapters;
    return { chapterCount: chapters.length };
  }

  private readChapter(chapterIndex: number): IndexedParagraph[] {
    const chapter = this.chapters[chapterIndex];
    if (!chapter) throw new RangeError(`There is no chapter ${chapterIndex}`);
    try {
      const markup = this.readText(chapter.path);
      return markup === null ? [] : readChapter(markup, chapter);
    } catch (error) {
      // The reader skips it as well. All others can still be searched.
      console.info(`Could not read "${chapter.path}"`, error);
      return [];
    }
  }
}
