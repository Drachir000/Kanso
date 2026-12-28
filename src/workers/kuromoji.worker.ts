/**
 * Splits Japanese sentences into words and knows how they are read. Its dictionary takes a moment
 * to load and about 100 MB of memory, so this only runs once somebody has asked for a reading.
 */
import baseUrl from '@patdx/kuromoji/dict/base.dat.gz?url';
import ccUrl from '@patdx/kuromoji/dict/cc.dat.gz?url';
import checkUrl from '@patdx/kuromoji/dict/check.dat.gz?url';
import tidUrl from '@patdx/kuromoji/dict/tid.dat.gz?url';
import tidMapUrl from '@patdx/kuromoji/dict/tid_map.dat.gz?url';
import tidPosUrl from '@patdx/kuromoji/dict/tid_pos.dat.gz?url';
import unkUrl from '@patdx/kuromoji/dict/unk.dat.gz?url';
import unkCharUrl from '@patdx/kuromoji/dict/unk_char.dat.gz?url';
import unkCompatUrl from '@patdx/kuromoji/dict/unk_compat.dat.gz?url';
import unkInvokeUrl from '@patdx/kuromoji/dict/unk_invoke.dat.gz?url';
import unkMapUrl from '@patdx/kuromoji/dict/unk_map.dat.gz?url';
import unkPosUrl from '@patdx/kuromoji/dict/unk_pos.dat.gz?url';
import type { KuromojiRequest } from './kuromoji-messages';
import { KuromojiHost } from './kuromoji/kuromoji-host';

/** The names that the library asks for. In the finished app, the files are called differently. */
const FILES: Readonly<Record<string, string>> = {
  'base.dat.gz': baseUrl,
  'cc.dat.gz': ccUrl,
  'check.dat.gz': checkUrl,
  'tid.dat.gz': tidUrl,
  'tid_map.dat.gz': tidMapUrl,
  'tid_pos.dat.gz': tidPosUrl,
  'unk.dat.gz': unkUrl,
  'unk_char.dat.gz': unkCharUrl,
  'unk_compat.dat.gz': unkCompatUrl,
  'unk_invoke.dat.gz': unkInvokeUrl,
  'unk_map.dat.gz': unkMapUrl,
  'unk_pos.dat.gz': unkPosUrl,
};

const host = new KuromojiHost(async (name) => {
  const url = FILES[name];
  if (url === undefined) throw new Error(`The dictionary has no file "${name}"`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
  return response.arrayBuffer();
});

self.addEventListener('message', ({ data }: MessageEvent<KuromojiRequest>) => {
  void host.answer(data).then((response) => self.postMessage(response));
});
