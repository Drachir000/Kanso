import type { ArchiveWorker } from '../../src/engines/comic/archive-client';
import type { ArchiveRequest } from '../../src/workers/archive-messages';
import { ArchiveHost } from '../../src/workers/archive/archive-host';
import { createMessageLoop } from '../../src/workers/archive/message-loop';
import { wasmFromDisk } from './archive-wasm';

/**
 * Does the same as `archive.worker.ts`, but on the thread of the test, because Node.js has no web
 * workers. Messages are copied or transferred as in a browser. To let the app use it:
 * `vi.stubGlobal('Worker', InThreadArchiveWorker)`.
 */
export class InThreadArchiveWorker implements ArchiveWorker {
  /** All workers since the last `reset()`. */
  static instances: InThreadArchiveWorker[] = [];
  static reset(): void {
    this.instances = [];
  }

  readonly requests: ArchiveRequest[] = [];
  isTerminated = false;
  private readonly events = new EventTarget();
  private readonly handle = createMessageLoop(
    new ArchiveHost(wasmFromDisk),
    (response, transfer) => {
      const data = structuredClone(response, { transfer: transfer as ArrayBuffer[] });
      if (!this.isTerminated) this.events.dispatchEvent(new MessageEvent('message', { data }));
    },
  );

  constructor() {
    InThreadArchiveWorker.instances.push(this);
  }

  postMessage(message: unknown, transfer?: unknown): void {
    const request = structuredClone(message as ArchiveRequest, {
      transfer: transfer as ArrayBuffer[],
    });
    this.requests.push(request);
    this.handle(request);
  }

  addEventListener(type: string, listener: unknown): void {
    this.events.addEventListener(type, listener as EventListener);
  }

  terminate(): void {
    this.isTerminated = true;
  }
}
