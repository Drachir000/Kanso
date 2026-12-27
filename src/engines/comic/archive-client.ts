import {
  ArchiveError,
  type ArchiveCommand,
  type ArchiveManifest,
  type ArchiveResponse,
  type ExtractedEntry,
} from '@/workers/archive-messages';

/** The part of `Worker` that is used here, so that tests can replace it. */
export type ArchiveWorker = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

const startWorker = (): ArchiveWorker =>
  new Worker(new URL('../../workers/archive.worker.ts', import.meta.url), {
    type: 'module',
    name: 'kanso-archive',
  });

/**
 * Talks to `archive.worker.ts`. All archives share one worker. It only runs while an archive is
 * open, because ending it is the only sure way to give all of its memory back.
 */
export class ArchiveClient {
  private worker: ArchiveWorker | null = null;
  private readonly pending = new Map<number, PendingCall>();
  private readonly openArchives = new Set<string>();
  private nextId = 1;

  constructor(private readonly createWorker: () => ArchiveWorker = startWorker) {}

  /** With `transfer`, the worker takes the bytes over, and the caller cannot use them any more. */
  async open(
    archiveId: string,
    bytes: Uint8Array,
    { transfer }: { transfer: boolean },
  ): Promise<ArchiveManifest> {
    this.openArchives.add(archiveId);
    try {
      // Sending a part of a buffer would copy or give away all of it.
      const isWhole = bytes.byteLength === bytes.buffer.byteLength;
      const message = isWhole ? bytes : new Uint8Array(bytes);
      return await this.send<ArchiveManifest>(
        { type: 'openArchive', archiveId, bytes: message },
        transfer || !isWhole ? [message.buffer] : [],
      );
    } catch (error) {
      this.release(archiveId);
      throw error;
    }
  }

  extract(archiveId: string, path: string): Promise<ExtractedEntry> {
    if (!this.openArchives.has(archiveId)) return Promise.reject(new Error('Archive is closed'));
    return this.send({ type: 'extractEntry', archiveId, path });
  }

  async close(archiveId: string): Promise<void> {
    if (!this.openArchives.has(archiveId)) return;
    try {
      if (this.openArchives.size > 1) await this.send({ type: 'closeArchive', archiveId });
    } finally {
      this.release(archiveId);
    }
  }

  /** The result type follows the command, as defined in `archive-messages.ts`. */
  private send<T>(command: ArchiveCommand, transfer: Transferable[] = []): Promise<T> {
    const worker = (this.worker ??= this.start());
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
      try {
        worker.postMessage({ ...command, id }, transfer);
      } catch (error) {
        this.pending.delete(id);
        reject(new ArchiveError('too-large', 'The archive cannot be copied', { cause: error }));
      }
    });
  }

  private start(): ArchiveWorker {
    const worker = this.createWorker();
    worker.addEventListener('message', (event) => {
      if (worker === this.worker) this.settle((event as MessageEvent<ArchiveResponse>).data);
    });
    const fail = (reason: string) => {
      if (worker === this.worker) this.stop(new Error(reason));
    };
    worker.addEventListener('error', (event) =>
      fail((event as Partial<ErrorEvent>).message || 'The archive worker failed'),
    );
    worker.addEventListener('messageerror', () => fail('An answer of the worker was unreadable'));
    return worker;
  }

  private settle(response: ArchiveResponse): void {
    const call = this.pending.get(response.id);
    if (!call) return;
    this.pending.delete(response.id);

    if (response.ok) {
      call.resolve(response.value);
      return;
    }
    const { message, code } = response.error;
    call.reject(code ? new ArchiveError(code, message) : new Error(message));
  }

  private release(archiveId: string): void {
    this.openArchives.delete(archiveId);
    if (this.openArchives.size === 0) this.stop(new Error('Archive is closed'));
  }

  /** The next call starts a new worker, which knows nothing about the archives of the old one. */
  private stop(reason: Error): void {
    this.worker?.terminate();
    this.worker = null;
    this.openArchives.clear();
    const calls = [...this.pending.values()];
    this.pending.clear();
    for (const call of calls) call.reject(reason);
  }
}
