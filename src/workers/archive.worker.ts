/**
 * Unpacks comic archives. Reading RAR and 7z keeps a processor busy for seconds, which must not
 * happen on the UI thread.
 */
import libarchiveUrl from 'libarchive.js/src/webworker/wasm-gen/libarchive.wasm?url';
import unrarUrl from 'node-unrar-js/esm/js/unrar.wasm?url';
import { ArchiveHost } from './archive/archive-host';
import { createMessageLoop } from './archive/message-loop';
import type { ArchiveRequest } from './archive-messages';

/** Loading the files here means that the libraries never have to find them on their own. */
const load = async (url: string): Promise<ArrayBuffer> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
  return response.arrayBuffer();
};

const host = new ArchiveHost({
  libarchive: () => load(libarchiveUrl),
  unrar: () => load(unrarUrl),
});
const handleRequest = createMessageLoop(host, (response, transfer) =>
  self.postMessage(response, { transfer }),
);

self.addEventListener('message', ({ data }: MessageEvent<ArchiveRequest>) => handleRequest(data));
