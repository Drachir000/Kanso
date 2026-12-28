/**
 * Reads the text of an ebook for the search. Unpacking and taking apart a long novel would make the
 * pages stutter on the UI thread.
 */
import { IndexerHost } from './indexer/indexer-host';
import type { IndexerRequest } from './indexer-messages';

const host = new IndexerHost();

self.addEventListener('message', ({ data }: MessageEvent<IndexerRequest>) =>
  self.postMessage(host.answer(data)),
);
