/**
 * Turns the original files of a dictionary into a pack. That takes seconds and more than 100 MB of
 * memory, so there is one worker for each pack, and it is ended right after that.
 */
import libarchiveUrl from 'libarchive.js/src/webworker/wasm-gen/libarchive.wasm?url';
import type { BuildRequest, BuildResponse } from './dict-builder-messages';
import { buildPack } from './dict-builder/build-pack';

const send = (response: BuildResponse, transfer: Transferable[] = []) =>
  self.postMessage(response, { transfer });

const loadLibarchive = async (): Promise<ArrayBuffer> => {
  const response = await fetch(libarchiveUrl);
  if (!response.ok) throw new Error(`Could not load ${libarchiveUrl}: ${response.status}`);
  return response.arrayBuffer();
};

self.addEventListener('message', ({ data }: MessageEvent<BuildRequest>) => {
  buildPack(data, {
    loadLibarchive,
    onProgress: (progress) => send({ type: 'progress', ...progress }),
  }).then(
    (bytes) => send({ type: 'done', bytes }, [bytes.buffer]),
    (error: unknown) => send({ type: 'failed', message: String(error) }),
  );
});
