import type { BuildProgress, BuildRequest, BuildResponse } from '@/workers/dict-builder-messages';

/** The part of `Worker` that is used here, so that tests can replace it. */
export type DictBuilderWorker = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

/**
 * Lets `dict-builder.worker.ts` build a pack. It gets a worker of its own, because ending that is the
 * only sure way to stop at once and to give all of its memory back. The worker takes the files over,
 * so the caller cannot use them any more. Rejects with the reason of `signal` if that ends it.
 */
export function buildDictionary(
  request: BuildRequest,
  options: { onProgress: (progress: BuildProgress) => void; signal?: AbortSignal | undefined },
): Promise<Uint8Array> {
  const { onProgress, signal } = options;
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker: DictBuilderWorker = new Worker(
      new URL('../workers/dict-builder.worker.ts', import.meta.url),
      { type: 'module', name: 'kanso-dict-builder' },
    );
    const end = () => {
      worker.terminate();
      signal?.removeEventListener('abort', onAbort);
    };
    const fail = (error: Error) => {
      end();
      reject(error);
    };
    const onAbort = () => fail(signal?.reason as Error);
    signal?.addEventListener('abort', onAbort);

    worker.addEventListener('message', (event) => {
      const { data } = event as MessageEvent<BuildResponse>;
      if (data.type === 'progress') {
        onProgress({ phase: data.phase, fraction: data.fraction });
      } else if (data.type === 'done') {
        end();
        resolve(data.bytes);
      } else {
        fail(new Error(data.message));
      }
    });
    worker.addEventListener('error', (event) =>
      fail(new Error((event as Partial<ErrorEvent>).message || 'The dictionary builder failed')),
    );
    worker.postMessage(
      request,
      request.files.map(({ buffer }) => buffer),
    );
  });
}
