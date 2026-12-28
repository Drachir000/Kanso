import type {
  IndexedParagraph,
  IndexerCommand,
  IndexerResponse,
  OpenedBook,
} from '@/workers/indexer-messages';

/** The part of `Worker` that is used here, so that tests can replace it. */
export type IndexerWorker = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/**
 * Talks to `indexer.worker.ts`. Every book gets a worker of its own, because ending it is the only
 * sure way to stop it at once and to give all of its memory back.
 */
export class IndexerClient {
  private readonly worker: IndexerWorker;
  private readonly pending = new Map<number, PendingCall>();
  private nextId = 1;
  private closed: Error | null = null;

  constructor() {
    this.worker = new Worker(new URL('../workers/indexer.worker.ts', import.meta.url), {
      type: 'module',
      name: 'kanso-indexer',
    });
    this.worker.addEventListener('message', (event) =>
      this.settle((event as MessageEvent<IndexerResponse>).data),
    );
    this.worker.addEventListener('error', (event) =>
      this.close(new Error((event as Partial<ErrorEvent>).message || 'The indexer failed')),
    );
  }

  /** The worker takes the bytes over, so the caller cannot use them any more. */
  openBook(bytes: Uint8Array): Promise<OpenedBook> {
    // Sending a part of a buffer would give away all of it.
    const isWhole = bytes.byteLength === bytes.buffer.byteLength;
    const message = isWhole ? bytes : new Uint8Array(bytes);
    return this.send({ type: 'openBook', bytes: message }, [message.buffer]);
  }

  readChapter(chapterIndex: number): Promise<IndexedParagraph[]> {
    return this.send({ type: 'readChapter', chapterIndex });
  }

  /** Stops at once. Whatever is still waiting for an answer is rejected with `reason`. */
  close(reason = new Error('The indexer was closed')): void {
    if (this.closed) return;
    this.closed = reason;
    this.worker.terminate();
    for (const call of this.pending.values()) call.reject(reason);
    this.pending.clear();
  }

  /** The result type follows the command, as defined in `indexer-messages.ts`. */
  private send<T>(command: IndexerCommand, transfer: Transferable[] = []): Promise<T> {
    if (this.closed) return Promise.reject(this.closed);
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
      this.worker.postMessage({ ...command, id }, transfer);
    });
  }

  private settle(response: IndexerResponse): void {
    const call = this.pending.get(response.id);
    this.pending.delete(response.id);
    if (response.ok) call?.resolve(response.value);
    else call?.reject(new Error(response.message));
  }
}
