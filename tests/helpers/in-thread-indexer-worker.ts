import type { IndexerWorker } from '../../src/services/indexer-client';
import type { IndexerRequest } from '../../src/workers/indexer-messages';
import { IndexerHost } from '../../src/workers/indexer/indexer-host';

/**
 * Does the same as `indexer.worker.ts`, but on the thread of the test, because Node.js has no web
 * workers. To let the app use it: `vi.stubGlobal('Worker', InThreadIndexerWorker)`.
 */
export class InThreadIndexerWorker implements IndexerWorker {
  /** All workers since the last `reset()`. */
  static instances: InThreadIndexerWorker[] = [];
  /** Runs before each request is answered. */
  static beforeAnswer: (request: IndexerRequest) => Promise<void> | void = () => undefined;
  static reset(): void {
    this.instances = [];
    this.beforeAnswer = () => undefined;
  }

  readonly requests: IndexerRequest[] = [];
  isTerminated = false;
  private readonly events = new EventTarget();
  private readonly host = new IndexerHost();

  constructor() {
    InThreadIndexerWorker.instances.push(this);
  }

  postMessage(message: unknown, transfer?: unknown): void {
    const request = structuredClone(message as IndexerRequest, {
      transfer: transfer as ArrayBuffer[],
    });
    this.requests.push(request);
    void this.answer(request);
  }

  addEventListener(type: string, listener: unknown): void {
    this.events.addEventListener(type, listener as EventListener);
  }

  terminate(): void {
    this.isTerminated = true;
  }

  private async answer(request: IndexerRequest): Promise<void> {
    await InThreadIndexerWorker.beforeAnswer(request);
    if (this.isTerminated) return;
    const data = structuredClone(this.host.answer(request));
    this.events.dispatchEvent(new MessageEvent('message', { data }));
  }
}
