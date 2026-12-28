import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { KuromojiWorker } from '../../src/services/kuromoji-client';
import type { KuromojiRequest, KuromojiResponse } from '../../src/workers/kuromoji-messages';
import type { LoadDictionaryFile } from '../../src/workers/kuromoji/dictionary-file';
import { KuromojiHost } from '../../src/workers/kuromoji/kuromoji-host';

const { resolve } = createRequire(import.meta.url);

/** The real dictionary, from the disk instead of the web server. */
export const dictionaryFromDisk: LoadDictionaryFile = async (name) =>
  new Uint8Array(await readFile(resolve(`@patdx/kuromoji/dict/${name}`))).buffer;

/**
 * Stands in for `kuromoji.worker.ts`, because Node.js has no web workers. Without `answer`, it does
 * the same as the real one. An `answer` of null means that it never responds.
 */
export class InThreadKuromojiWorker implements KuromojiWorker {
  readonly requests: KuromojiRequest[] = [];
  isTerminated = false;
  private readonly events = new EventTarget();
  private readonly host = new KuromojiHost(dictionaryFromDisk);

  constructor(
    private readonly answer: (
      request: KuromojiRequest,
    ) => Promise<KuromojiResponse> | KuromojiResponse | null = (request) =>
      this.host.answer(request),
  ) {}

  postMessage(message: unknown): void {
    const request = structuredClone(message as KuromojiRequest);
    this.requests.push(request);
    void Promise.resolve(this.answer(request)).then((response) => {
      if (!response || this.isTerminated) return;
      const data = structuredClone(response);
      this.events.dispatchEvent(new MessageEvent('message', { data }));
    });
  }

  addEventListener(type: string, listener: unknown): void {
    this.events.addEventListener(type, listener as EventListener);
  }

  terminate(): void {
    this.isTerminated = true;
  }

  /** Like an exception that nobody caught inside of the worker. */
  crash(message: string): void {
    this.events.dispatchEvent(Object.assign(new Event('error'), { message }));
  }
}
