import type { KuromojiCommand, KuromojiResponse, KuromojiToken } from '@/workers/kuromoji-messages';

/** The part of `Worker` that is used here, so that tests can replace it. */
export type KuromojiWorker = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** A slow phone needs a second or two for the dictionary, and a few milliseconds for a sentence. */
const MAX_LOADING_MS = 30_000;
const MAX_SENTENCE_MS = 5_000;

const startWorker = (): KuromojiWorker =>
  new Worker(new URL('../workers/kuromoji.worker.ts', import.meta.url), {
    type: 'module',
    name: 'kanso-kuromoji',
  });

/**
 * Talks to `kuromoji.worker.ts`. The worker starts with the first request and then keeps its
 * dictionary, until `dispose()` ends it. After that, or after a failure, the next request starts a
 * new one.
 */
export class KuromojiClient {
  private worker: KuromojiWorker | null = null;
  private ready: Promise<void> | null = null;
  private readonly pending = new Map<number, PendingCall>();
  private nextId = 1;

  constructor(private readonly createWorker: () => KuromojiWorker = startWorker) {}

  /** Resolves once the dictionary is loaded. */
  warmUp(): Promise<void> {
    if (this.ready) return this.ready;
    const ready = this.send<unknown>({ type: 'warmUp' }, MAX_LOADING_MS).then(() => undefined);
    this.ready = ready;
    ready.catch(() => {
      if (this.ready === ready) this.ready = null;
    });
    return ready;
  }

  async tokenize(sentence: string): Promise<KuromojiToken[]> {
    await this.warmUp();
    return this.send({ type: 'tokenize', sentence }, MAX_SENTENCE_MS);
  }

  /** Ends the worker, which is the only sure way to get its memory back. */
  dispose(reason = new Error('The analyzer was closed')): void {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    const calls = [...this.pending.values()];
    this.pending.clear();
    for (const call of calls) {
      clearTimeout(call.timer);
      call.reject(reason);
    }
  }

  /** The result type follows the command, as defined in `kuromoji-messages.ts`. */
  private send<T>(command: KuromojiCommand, limitMs: number): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      // Starting a worker may fail, too. Then this rejects as well.
      const worker = (this.worker ??= this.start());
      const timer = setTimeout(
        () => this.dispose(new Error('The analyzer took too long')),
        limitMs,
      );
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject, timer });
      worker.postMessage({ ...command, id });
    });
  }

  private start(): KuromojiWorker {
    const worker = this.createWorker();
    worker.addEventListener('message', (event) => {
      if (worker === this.worker) this.settle((event as MessageEvent<KuromojiResponse>).data);
    });
    worker.addEventListener('error', (event) => {
      const { message } = event as Partial<ErrorEvent>;
      if (worker === this.worker) this.dispose(new Error(message || 'The analyzer failed'));
    });
    return worker;
  }

  private settle(response: KuromojiResponse): void {
    const call = this.pending.get(response.id);
    if (!call) return;
    this.pending.delete(response.id);
    clearTimeout(call.timer);
    if (response.ok) call.resolve(response.value);
    else call.reject(new Error(response.message));
  }
}
