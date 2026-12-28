import { RARE, type PackEntry } from './dict-pack';
import { ElementCutter } from './element-cutter';
import { readAttributes, readMarkup, readMarkupTree, type MarkupElement } from './markup-tokens';

/*
 * Dictionaries of FreeDict in their original format, which is a part of TEI:
 *
 *   <entry>
 *     <form><orth>Haus</orth><pron>haʊs</pron></form>
 *     <gramGrp><pos>n</pos><gen>neut</gen></gramGrp>
 *     <sense><cit type="trans"><quote>house</quote></cit></sense>
 *   </entry>
 */

/** What dictionaries call the parts of speech. Anything else stays the way it is. */
const GRAMMAR: Readonly<Record<string, string>> = {
  n: 'noun',
  pn: 'proper noun',
  v: 'verb',
  vt: 'transitive verb',
  vi: 'intransitive verb',
  a: 'adjective',
  adj: 'adjective',
  adv: 'adverb',
  pron: 'pronoun',
  prep: 'preposition',
  conj: 'conjunction',
  int: 'interjection',
  interj: 'interjection',
  num: 'numeral',
  art: 'article',
  prt: 'particle',
  cop: 'copula',
  expr: 'expression',
  abbr: 'abbreviation',
  // Of a noun.
  masc: 'masculine',
  fem: 'feminine',
  neut: 'neuter',
  pl: 'plural',
};
/** Too common to be worth a word. */
const IS_SINGULAR = /^(sg|sing|singular)$/i;

/** `possessiveAdjective` is a word of the format. A short code that nobody knows is dropped. */
function describeGrammar(code: string): string {
  const known = GRAMMAR[code.toLowerCase()];
  if (known !== undefined) return known;
  if (code.length <= 2 || IS_SINGULAR.test(code)) return '';
  return code.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

type SenseField = 'translation' | 'definition';
type EntryField = 'spelling' | 'sound' | 'pos' | 'gen' | 'number';
interface OpenElement {
  name: string;
  /** Nothing inside of it counts. */
  isSkipped: boolean;
  field: SenseField | EntryField | null;
}

/**
 * The words of one entry. Goes through the markup once and builds no tree, because the largest
 * dictionary has half a million entries.
 */
function* readEntry(markup: string): Generator<PackEntry> {
  const found: Record<EntryField, string[]> = {
    spelling: [],
    sound: [],
    pos: [],
    gen: [],
    number: [],
  };
  // The first one is for what stands outside of any meaning.
  const senses: Record<SenseField, string[]>[] = [{ translation: [], definition: [] }];
  const openSenses = [0];
  const open: OpenElement[] = [];
  let text = '';

  const finish = ({ name, field }: OpenElement) => {
    if (name === 'sense') openSenses.pop();
    const value = field === null ? '' : tidy(text);
    if (field === null || value === '') return;
    if (field === 'translation' || field === 'definition') {
      senses[openSenses.at(-1) ?? 0]?.[field].push(value);
    } else {
      found[field].push(value);
    }
  };

  for (const token of readMarkup(markup)) {
    const parent = open.at(-1);
    if (token.type === 'text') {
      if (parent && !parent.isSkipped && open.some(({ field }) => field !== null)) {
        text += token.text;
      }
    } else if (token.type === 'open') {
      if (token.isEmpty) continue;
      const element = describeElement(token.name, token.tag, open);
      if (element.name === 'sense') {
        openSenses.push(senses.push({ translation: [], definition: [] }) - 1);
      }
      if (element.field !== null) text = '';
      open.push(element);
    } else {
      const depth = open.findLastIndex(({ name }) => name === token.name);
      // Also closes elements that somebody forgot to close.
      while (depth >= 0 && open.length > depth) finish(open.pop() as OpenElement);
    }
  }

  // Some dictionaries explain the words in their own language, next to the translations.
  const hasTranslations = senses.some(({ translation }) => translation.length > 0);
  const glosses = senses
    .map((sense) => unique(sense[hasTranslations ? 'translation' : 'definition']).join('; '))
    .filter((gloss) => gloss !== '');
  if (glosses.length === 0) return;
  const pos = unique([...found.pos, ...found.gen, ...found.number].map(describeGrammar)).filter(
    (word) => word !== '',
  );
  for (const spelling of unique(found.spelling)) {
    yield {
      headword: spelling.normalize('NFC'),
      reading: found.sound[0] ?? '',
      pos: pos.join(', '),
      glosses,
      rank: RARE,
    };
  }
}

const unique = (texts: readonly string[]) => [...new Set(texts)];

function describeElement(name: string, tag: string, open: readonly OpenElement[]): OpenElement {
  const parent = open.at(-1);
  const element = { name, isSkipped: parent?.isSkipped ?? false, field: null };
  if (element.isSkipped) return element;
  const isInside = (container: string) => open.some((other) => other.name === container);
  switch (name) {
    case 'cit':
      // The others are examples and abbreviations.
      return { ...element, isSkipped: typeOf(tag) !== 'trans' };
    case 'quote':
      return isInside('cit') ? { ...element, field: 'translation' } : element;
    case 'orth':
      return isInside('form') && !isInside('cit') ? { ...element, field: 'spelling' } : element;
    case 'pron':
      return isInside('cit') ? element : { ...element, field: 'sound' };
    case 'pos':
    case 'gen':
    case 'number':
      // Inside of a translation, this is about the other language.
      return isInside('cit') ? element : { ...element, field: name };
    case 'def':
      return isInside('cit') ? element : { ...element, field: 'definition' };
    case 'note': {
      const isDefinition = parent?.field !== 'definition' && typeOf(tag) === 'def';
      return isDefinition ? { ...element, field: 'definition' } : { ...element, isSkipped: true };
    }
    default:
      return element;
  }
}

const typeOf = (tag: string) => readAttributes(tag).get('type');

/** All elements with one name, however deep they are. */
function findAll(element: MarkupElement, name: string): MarkupElement[] {
  return element.children.flatMap((child) => {
    if (typeof child === 'string') return [];
    return child.name === name ? [child] : findAll(child, name);
  });
}

const contentOf = (element: MarkupElement): string =>
  element.children.map((child) => (typeof child === 'string' ? child : contentOf(child))).join('');

/** Reads a dictionary in pieces of any size. The largest one is longer than any text can be. */
export class FreedictReader {
  private readonly entries = new ElementCutter('entry');

  *read(piece: string): Generator<PackEntry> {
    for (const markup of this.entries.push(piece)) yield* readEntry(markup);
  }

  /** Name, authors and licence, as the dictionary itself states them. Empty before the first entry. */
  get attribution(): string {
    const head = readMarkupTree(this.entries.head);
    if (!head) return '';
    const read = (element: MarkupElement | undefined, name: string) =>
      element ? findAll(element, name).map((found) => tidy(contentOf(found))) : [];
    const [title = ''] = read(findAll(head, 'titlestmt')[0], 'title');
    const terms = read(findAll(head, 'availability')[0], 'p').filter((text) => text !== '');
    const isCopyright = (text: string) => /^(copyright|\(c\)|©)/i.test(text);
    // What follows the licence is how to get its text, and that there is no warranty.
    const licence = terms.find((text) => !isCopyright(text)) ?? '';
    return [title, ...terms.filter(isCopyright), licence]
      .filter((text) => text !== '')
      .map((text) => text.replace(/\.?$/, '.'))
      .join(' ');
  }
}
