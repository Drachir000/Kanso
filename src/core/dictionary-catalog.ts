import { z } from 'zod';
import { relayPathOf } from './dictionary-sources';
import type { DictPack } from './dictionary';
import { languageName } from './library-filter';

/*
 * Dictionaries that Kanso can download and turn into packs by itself. All of them have a free
 * licence. Nothing in here goes online.
 */

const catalogPackSchema = z.object({
  /** Also the id of the installed pack. */
  id: z.string().regex(/^[a-z\d][a-z\d-]{0,38}[a-z\d]$/),
  name: z.string().min(1),
  /** Language of the words, such as `ja`. */
  language: z.string().regex(/^[a-z]{2,3}$/),
  /** What the files contain. */
  format: z.enum(['wordnet', 'jmdict', 'freedict']),
  files: z
    .array(
      z.object({
        /** Has to be one that the desktop app can reach. */
        url: z.string().refine((url) => relayPathOf(url) !== null),
        /** In bytes. */
        size: z.number().int().positive(),
      }),
    )
    .min(1),
  /** About as many as the pack will have. */
  wordCount: z.number().int().positive(),
  /** Empty if the files say it themselves. */
  version: z.string(),
  /** Who made it, in one or two words. */
  publisher: z.string().min(1),
  /** Short name of the licence. Empty if only the files say it. */
  license: z.string(),
  /** For the installed pack. Empty if the files say it themselves. */
  attribution: z.string(),
});

export type CatalogPack = Readonly<z.infer<typeof catalogPackSchema>>;

/** These say that there is none, or that nobody knows. */
const NO_LANGUAGE = ['und', 'unknown', 'mul', 'zxx'];

/** `de` for `de-DE`, `deu` and `ger`. Empty if there is no such language. */
export function primaryLanguage(tag: string): string {
  try {
    const locale = new Intl.Locale(tag.trim().replaceAll('_', '-'));
    // Contrary to its type, `und` has none.
    const language = locale.language as string | undefined;
    return language === undefined || NO_LANGUAGE.includes(language) ? '' : language;
  } catch {
    return '';
  }
}

const FREEDICT = 'https://download.freedict.org/dictionaries';

/** The first one for a language is what Kanso recommends. */
export const DICTIONARY_CATALOG: readonly CatalogPack[] = z.array(catalogPackSchema).parse([
  {
    id: 'english-wordnet',
    name: 'Open English WordNet',
    language: 'en',
    format: 'wordnet',
    files: [
      { url: 'https://en-word.net/downloads/english-wordnet-2026-json.zip', size: 9_392_609 },
    ],
    wordCount: 136_018,
    version: '2026',
    publisher: 'Open English WordNet',
    license: 'CC BY 4.0',
    attribution:
      'Open English WordNet 2026 by the Open English WordNet team (en-word.net), derived from ' +
      'Princeton WordNet, CC BY 4.0',
  },
  {
    // The same as that of the packs from `pnpm dict:build`, so that they count as installed.
    id: 'jmdict-en',
    name: 'JMdict (Japanese – English)',
    language: 'ja',
    format: 'jmdict',
    files: [
      { url: 'https://www.edrdg.org/pub/Nihongo/JMdict_e.gz', size: 10_651_227 },
      { url: 'https://www.edrdg.org/kanjidic/kanjidic2.xml.gz', size: 1_488_573 },
    ],
    wordCount: 336_973,
    version: '',
    publisher: 'EDRDG',
    license: 'CC BY-SA 4.0',
    attribution: '',
  },
  freedictPack({
    pair: 'deu-eng',
    version: '1.9-fd1',
    size: 18_183_480,
    wordCount: 517_534,
    license: 'GPL 3.0 and AGPL 3.0',
  }),
  freedictPack({
    pair: 'fra-eng',
    version: '0.4.1',
    size: 214_980,
    wordCount: 8_505,
    license: 'GPL 2.0 or later',
  }),
  freedictPack({
    pair: 'spa-eng',
    version: '0.3.1',
    size: 121_624,
    wordCount: 4_502,
    license: 'GPL 2.0 or later',
  }),
  freedictPack({
    pair: 'eng-deu',
    version: '1.9-fd1',
    size: 16_742_600,
    wordCount: 460_315,
    license: 'GPL 3.0 and AGPL 3.0',
  }),
]);

function freedictPack(dictionary: {
  /** Both languages, such as `deu-eng`. */
  pair: string;
  version: string;
  url?: string;
  size: number;
  wordCount: number;
  license: string;
}): CatalogPack {
  const { pair, version, size, wordCount, license } = dictionary;
  const [from = '', to = ''] = pair.split('-').map(primaryLanguage);
  const url = `${FREEDICT}/${pair}/${version}/freedict-${pair}-${version}.src.tar.xz`;
  return {
    id: `freedict-${pair}`,
    name: `${languageName(from)} – ${languageName(to)}`,
    language: from,
    format: 'freedict',
    files: [{ url: dictionary.url ?? url, size }],
    wordCount,
    version,
    publisher: 'FreeDict',
    license,
    attribution: '',
  };
}

/**
 * Dictionaries for the words of a book, the best one first. None if there is already a pack for that
 * language, even one that is turned off, or if nobody knows the language.
 */
export function findRecommendedPacksForLanguage(
  bookLanguage: string,
  installedPacks: readonly Pick<DictPack, 'language'>[],
  catalog: readonly CatalogPack[] = DICTIONARY_CATALOG,
): CatalogPack[] {
  const language = primaryLanguage(bookLanguage);
  const isKnown = installedPacks.some((pack) => primaryLanguage(pack.language) === language);
  if (language === '' || isKnown) return [];
  return catalog.filter((pack) => pack.language === language);
}

/** The part of https://freedict.org/freedict-database.json that is needed here. */
const freedictSchema = z.object({
  name: z.string().regex(/^[a-z]{3}-[a-z]{3}$/),
  headwords: z.coerce.number().int().positive(),
  releases: z.array(
    z.object({
      URL: z.string(),
      platform: z.string(),
      size: z.coerce.number().int().positive(),
      version: z.string(),
    }),
  ),
});

/**
 * All dictionaries of FreeDict, by name. Leaves out what cannot be used, for example because it would
 * be downloaded from somewhere else. Throws if this is no list.
 */
export function parseFreedictCatalog(json: unknown): CatalogPack[] {
  const packs = z
    .array(z.unknown())
    .parse(json)
    .flatMap((item) => {
      const { data } = freedictSchema.safeParse(item);
      // The original, which all other formats are made from.
      const release = data?.releases.find(({ platform }) => platform === 'src');
      if (!data || !release) return [];
      const pack = freedictPack({
        pair: data.name,
        version: release.version,
        url: release.URL,
        size: release.size,
        wordCount: data.headwords,
        license: '',
      });
      return catalogPackSchema.safeParse(pack).data ?? [];
    });
  return packs.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** `about 140,000 words`. Not exact, because many of these dictionaries still grow. */
export const describeWordCount = (count: number): string =>
  `about ${Number(count.toPrecision(2)).toLocaleString('en')} words`;

/** All bytes that have to be downloaded. */
export const downloadSizeOf = ({ files }: CatalogPack): number =>
  files.reduce((sum, { size }) => sum + size, 0);
