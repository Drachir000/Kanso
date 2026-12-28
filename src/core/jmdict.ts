import { RARE, type PackEntry, type PackKanji } from './dict-pack.ts';
import { ElementCutter } from './element-cutter.ts';
import { readMarkupTree, type MarkupElement } from './markup-tokens.ts';

/*
 * JMdict and KANJIDIC2, the dictionaries of the Electronic Dictionary Research and Development Group.
 */

export const JMDICT_ATTRIBUTION =
  'JMdict and KANJIDIC2 by the Electronic Dictionary Research and Development Group (edrdg.org), ' +
  'used under its licence, CC BY-SA 4.0';

const childrenOf = (element: MarkupElement, name: string): MarkupElement[] =>
  element.children.flatMap((child) =>
    typeof child !== 'string' && child.name === name ? [child] : [],
  );

const textOf = (element: MarkupElement): string =>
  element.children
    .map((child) => (typeof child === 'string' ? child : textOf(child)))
    .join('')
    .trim();

const textsOf = (element: MarkupElement, name: string): string[] =>
  childrenOf(element, name)
    .map(textOf)
    .filter((text) => text !== '');

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

/** `<!ENTITY v1 "Ichidan verb">`: abbreviations that JMdict defines for itself. */
function readAbbreviations(head: string): Map<string, string> {
  return new Map(
    Array.from(
      head.matchAll(/<!ENTITY\s+([\w-]+)\s+"([^"]*)"\s*>/g),
      ([, name = '', text = '']) => [name, text],
    ),
  );
}

/** Long explanations that would push the meaning off the screen. */
const SHORT_POS: Readonly<Record<string, string>> = {
  'noun (common) (futsuumeishi)': 'noun',
  'adjective (keiyoushi)': 'i-adjective',
  'adjectival nouns or quasi-adjectives (keiyodoshi)': 'na-adjective',
  "nouns which may take the genitive case particle 'no'": 'no-adjective',
  'pre-noun adjectival (rentaishi)': 'pre-noun adjectival',
  'adverb (fukushi)': 'adverb',
  "adverb taking the 'to' particle": 'adverb with to',
  'interjection (kandoushi)': 'interjection',
  'noun or participle which takes the aux. verb suru': 'suru verb',
  'expressions (phrases, clauses, etc.)': 'expression',
};

/** Tags of common words, from `nf01` (the 500 most common ones) to words that are still usual. */
const PRIORITY_RANKS: Readonly<Record<string, number>> = {
  ichi1: 10_000,
  spec1: 15_000,
  gai1: 20_000,
  news1: 24_000,
  ichi2: 40_000,
  spec2: 40_000,
  gai2: 40_000,
  news2: 40_000,
};

function rankOf(tags: readonly string[]): number {
  const ranks = tags.map((tag) => {
    const [, group] = /^nf(\d+)$/.exec(tag) ?? [];
    return group ? Number(group) * 500 : (PRIORITY_RANKS[tag] ?? RARE);
  });
  return Math.min(RARE, ...ranks);
}

interface Sense {
  onlyWritten: string[];
  onlyRead: string[];
  pos: string[];
  gloss: string;
  isUsuallyKana: boolean;
}

/** What the abbreviation `uk` stands for. */
const USUALLY_KANA = 'word usually written using kana alone';

function readSenses(entry: MarkupElement): Sense[] {
  let pos: string[] = [];
  return childrenOf(entry, 'sense').flatMap((sense) => {
    // A meaning without its own ones has those of the meaning before it.
    const own = textsOf(sense, 'pos').map((text) => SHORT_POS[text] ?? text);
    if (own.length > 0) pos = own;
    // The large edition also has other languages.
    const glosses = childrenOf(sense, 'gloss').filter(
      ({ attributes }) => (attributes.get('lang') ?? 'eng') === 'eng',
    );
    if (glosses.length === 0) return [];
    return {
      onlyWritten: textsOf(sense, 'stagk'),
      onlyRead: textsOf(sense, 'stagr'),
      pos,
      gloss: glosses.map(textOf).join('; '),
      isUsuallyKana: textsOf(sense, 'misc').includes(USUALLY_KANA),
    };
  });
}

const allows = (only: readonly string[], form: string) => only.length === 0 || only.includes(form);

/**
 * Every way to write a word with every way to read it, as far as they belong together. Words such as
 * する are usually written in kana, although there are kanji for them, so they also get a row for that.
 */
function* readEntry(
  markup: string,
  abbreviations: ReadonlyMap<string, string>,
): Generator<PackEntry> {
  // Before anything else is decoded, because some have the same name as a character in HTML.
  const text = markup.replace(
    /&([\w-]+);/g,
    (match, name: string) => abbreviations.get(name) ?? match,
  );
  const entry = readMarkupTree(text);
  if (!entry) return;
  const senses = readSenses(entry);
  const spellings = childrenOf(entry, 'k_ele').flatMap((element) =>
    textsOf(element, 'keb').map((form) => ({ form, rank: rankOf(textsOf(element, 'ke_pri')) })),
  );
  const readings = childrenOf(entry, 'r_ele').flatMap((element) =>
    textsOf(element, 'reb').map((form) => ({
      form,
      rank: rankOf(textsOf(element, 're_pri')),
      only: textsOf(element, 're_restr'),
      isKanaOnly: childrenOf(element, 're_nokanji').length > 0,
    })),
  );

  const isKanaCommon = senses[0]?.isUsuallyKana ?? false;
  for (const reading of readings) {
    const inKana = { form: reading.form, rank: reading.rank };
    const inKanji = reading.isKanaOnly
      ? []
      : spellings.filter(({ form }) => allows(reading.only, form));
    const written = inKanji.length === 0 || isKanaCommon ? [inKana, ...inKanji] : inKanji;
    for (const { form, rank } of written) {
      const fitting = senses.filter(
        ({ onlyWritten, onlyRead }) => allows(onlyWritten, form) && allows(onlyRead, reading.form),
      );
      if (fitting.length === 0) continue;
      yield {
        headword: form,
        reading: reading.form,
        pos: unique(fitting.flatMap(({ pos }) => pos)).join(', '),
        glosses: fitting.map(({ gloss }) => gloss),
        // A rare spelling of a common word is still rare.
        rank: Math.max(rank, reading.rank),
      };
    }
  }
}

/** The day on which the files were made. */
export const versionOf = (xml: string): string =>
  /(?:created:\s*|<date_of_creation>)(\d{4}-\d\d-\d\d)/.exec(xml)?.[1] ?? '';

function readCharacter(markup: string): PackKanji | null {
  const character = readMarkupTree(markup);
  const [literal] = character ? textsOf(character, 'literal') : [];
  if (!character || !literal) return null;
  const [misc] = childrenOf(character, 'misc');
  const groups = childrenOf(character, 'reading_meaning').flatMap((all) =>
    childrenOf(all, 'rmgroup'),
  );
  const readings = (type: string) =>
    groups.flatMap((group) =>
      childrenOf(group, 'reading')
        .filter(({ attributes }) => attributes.get('r_type') === type)
        .map(textOf),
    );
  const number = (name: string) => {
    // Other numbers of strokes are common mistakes.
    const [first] = misc ? textsOf(misc, name) : [];
    return first === undefined ? null : Number(first);
  };
  return {
    literal,
    onyomi: readings('ja_on'),
    kunyomi: readings('ja_kun'),
    meanings: groups.flatMap((group) =>
      childrenOf(group, 'meaning')
        .filter(({ attributes }) => !attributes.has('m_lang'))
        .map(textOf),
    ),
    strokeCount: number('stroke_count'),
    jlptLevel: number('jlpt'),
    grade: number('grade'),
  };
}

/** Reads JMdict in pieces of any size, since the whole file is a very long text. */
export class JmdictReader {
  private readonly entries = new ElementCutter('entry');
  private abbreviations: ReadonlyMap<string, string> | null = null;

  /** Known as soon as there is an entry. */
  get version(): string {
    return versionOf(this.entries.head);
  }

  *read(piece: string): Generator<PackEntry> {
    for (const markup of this.entries.push(piece)) {
      this.abbreviations ??= readAbbreviations(this.entries.head);
      yield* readEntry(markup, this.abbreviations);
    }
  }
}

/** Does the same for KANJIDIC2. */
export class KanjidicReader {
  private readonly characters = new ElementCutter('character');

  *read(piece: string): Generator<PackKanji> {
    for (const markup of this.characters.push(piece)) {
      const kanji = readCharacter(markup);
      if (kanji) yield kanji;
    }
  }
}

export const parseJmdict = (xml: string): Generator<PackEntry> => new JmdictReader().read(xml);

export const parseKanjidic = (xml: string): Generator<PackKanji> => new KanjidicReader().read(xml);
