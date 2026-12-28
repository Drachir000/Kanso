/*
 * The only places that dictionaries are downloaded from by themselves. None of them lets web pages in,
 * so the desktop app asks its own server to pass the files on. `vite.config.ts` uses this list, too,
 * which is why it must not import anything.
 */

interface DictionarySource {
  host: string;
  /** A regular expression for the whole path. */
  path: string;
}

export const DICTIONARY_SOURCES: readonly DictionarySource[] = [
  // Open English WordNet
  { host: 'en-word.net', path: String.raw`/downloads/english-wordnet-\d{4}-json\.zip` },
  // JMdict and KANJIDIC2
  {
    host: 'www.edrdg.org',
    path: String.raw`/(?:pub/Nihongo/JMdict_e\.gz|kanjidic/kanjidic2\.xml\.gz)`,
  },
  // FreeDict. Versions such as `2024.10.06+fd1` are written with `%2B`.
  {
    host: 'download.freedict.org',
    path: String.raw`/dictionaries/[a-z]{3}-[a-z]{3}/\d(?:[\w.-]|%2B)*/freedict-[a-z]{3}-[a-z]{3}-\d(?:[\w.-]|%2B)*\.src\.tar\.xz`,
  },
];

const RELAY = '/relay/dictionary/';

/** The path of `source` on Kanso's own server, as a regular expression. */
export const relayPattern = ({ host, path }: DictionarySource): string =>
  `^${RELAY}${host.replaceAll('.', String.raw`\.`)}${path}$`;

/** The original path of something that was asked for with `relayPathOf()`. */
export const withoutRelay = (path: string, { host }: DictionarySource): string =>
  path.replace(`${RELAY}${host}`, '');

/** Where Kanso's own server passes a file on. Null for everything that is not on the list. */
export function relayPathOf(url: string): string | null {
  const source = DICTIONARY_SOURCES.find(({ host, path }) =>
    new RegExp(`^https://${host.replaceAll('.', String.raw`\.`)}${path}$`).test(url),
  );
  return source ? `${RELAY}${url.slice('https://'.length)}` : null;
}
