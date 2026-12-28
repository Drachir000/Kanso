import type { DictBuilderWorker } from '../../src/services/dict-builder-client';
import type { BuildRequest, BuildResponse } from '../../src/workers/dict-builder-messages';
import { buildPack } from '../../src/workers/dict-builder/build-pack';
import { wasmFromDisk } from './archive-wasm';

/**
 * Does the same as `dict-builder.worker.ts`, but on the thread of the test, because Node.js has no web
 * workers. To let the app use it: `vi.stubGlobal('Worker', InThreadDictBuilderWorker)`.
 */
export class InThreadDictBuilderWorker implements DictBuilderWorker {
  /** All workers since the last `reset()`. */
  static instances: InThreadDictBuilderWorker[] = [];
  /** Runs before each answer leaves the worker. */
  static beforeAnswer: (response: BuildResponse) => void = () => undefined;
  static reset(): void {
    this.instances = [];
    this.beforeAnswer = () => undefined;
  }

  isTerminated = false;
  private readonly events = new EventTarget();

  constructor() {
    InThreadDictBuilderWorker.instances.push(this);
  }

  postMessage(message: unknown, transfer?: unknown): void {
    const request = structuredClone(message as BuildRequest, {
      transfer: transfer as ArrayBuffer[],
    });
    void buildPack(request, {
      loadLibarchive: wasmFromDisk.libarchive,
      onProgress: (progress) => this.answer({ type: 'progress', ...progress }),
    }).then(
      (bytes) => this.answer({ type: 'done', bytes }),
      (error: unknown) => this.answer({ type: 'failed', message: String(error) }),
    );
  }

  addEventListener(type: string, listener: unknown): void {
    this.events.addEventListener(type, listener as EventListener);
  }

  terminate(): void {
    this.isTerminated = true;
  }

  private answer(data: BuildResponse): void {
    if (!this.isTerminated) InThreadDictBuilderWorker.beforeAnswer(data);
    // That may have ended it.
    if (!this.isTerminated) this.events.dispatchEvent(new MessageEvent('message', { data }));
  }
}
