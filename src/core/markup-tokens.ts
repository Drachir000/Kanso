/*
 * A small reader for XML and XHTML. `DOMParser` does not exist in workers. It does not check
 * anything and never fails, because real files are often damaged. It reads every character once,
 * since one large regular expression would take hours for a file that was made to be slow.
 */

export type MarkupToken =
  | { type: 'text'; text: string }
  /** The names are in lower case and without a prefix such as `opf:`. */
  | { type: 'open'; name: string; tag: string; isEmpty: boolean }
  | { type: 'close'; name: string };

/** An element with everything in it. */
export interface MarkupElement {
  name: string;
  attributes: ReadonlyMap<string, string>;
  children: MarkupNode[];
}
export type MarkupNode = MarkupElement | string;

/** Starts only at the beginning of a name, for the same reason. */
const ATTRIBUTES = /(?<![^\s=/])([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const TAG_NAME = /^\/?([^\s/]+)/;
const CDATA = '<![CDATA[';
/** May contain `<` that starts no tag. */
const RAW_TEXT = ['script', 'style'];
/** Deeper elements become part of the last one that fits. */
const MAX_DEPTH = 200;

/** Goes through a file from start to end. What is cut off at the end is left out. */
export function* readMarkup(source: string): Generator<MarkupToken> {
  // As in every XML parser. Otherwise positions in the text would differ from those on the page.
  const markup = source.includes('\r') ? source.replace(/\r\n?/g, '\n') : source;
  let position = 0;
  while (position < markup.length) {
    if (markup[position] !== '<') {
      const end = markup.indexOf('<', position);
      const next = end < 0 ? markup.length : end;
      yield { type: 'text', text: decodeEntities(markup.slice(position, next)) };
      position = next;
      continue;
    }
    const [opening, closing] = sectionAt(markup, position);
    const start = position + opening.length;
    const end = closing === '>' ? findTagEnd(markup, start) : markup.indexOf(closing, start);
    if (end < 0) return;
    position = end + closing.length;
    if (opening === CDATA) yield { type: 'text', text: markup.slice(start, end) };
    if (opening !== '<') continue;

    const tag = markup.slice(start, end);
    const name = localName(TAG_NAME.exec(tag)?.[1] ?? '');
    if (tag.startsWith('/')) {
      yield { type: 'close', name };
      continue;
    }
    const isEmpty = tag.endsWith('/');
    yield { type: 'open', name, tag, isEmpty };
    if (RAW_TEXT.includes(name) && !isEmpty) position = findRawEnd(markup, name, position);
  }
}

/** Where the closing tag of a script or style starts. */
function findRawEnd(markup: string, name: string, start: number): number {
  let position = markup.indexOf('</', start);
  while (position >= 0) {
    const nameStart = position + 2;
    if (markup.slice(nameStart, nameStart + name.length).toLowerCase() === name) return position;
    position = markup.indexOf('</', nameStart);
  }
  return markup.length;
}

function sectionAt(markup: string, position: number): [opening: string, closing: string] {
  if (markup.startsWith('<!--', position)) return ['<!--', '-->'];
  if (markup.startsWith(CDATA, position)) return [CDATA, ']]>'];
  if (markup.startsWith('<!', position)) return ['<!', '>'];
  if (markup.startsWith('<?', position)) return ['<?', '>'];
  return ['<', '>'];
}

/** The next `>` that is not part of a value in quotes. */
function findTagEnd(markup: string, start: number): number {
  let quote: string | null = null;
  for (let position = start; position < markup.length; position += 1) {
    const char = markup[position];
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return position;
    }
  }
  return -1;
}

const localName = (name: string) => name.slice(name.indexOf(':') + 1).toLowerCase();

/** The attributes of an opening tag. Names are in lower case and without a prefix. */
export function readAttributes(tag: string): Map<string, string> {
  return new Map(
    Array.from(tag.matchAll(ATTRIBUTES), ([, name = '', double, single]) => [
      localName(name),
      decodeEntities(double ?? single ?? ''),
    ]),
  );
}

/** Reads a small file, such as a table of contents, as a tree. Null if it has no elements. */
export function readMarkupTree(markup: string): MarkupElement | null {
  const root: MarkupElement = { name: '', attributes: new Map(), children: [] };
  const open: MarkupElement[] = [root];
  for (const token of readMarkup(markup)) {
    const parent = open.at(-1) ?? root;
    if (token.type === 'text') {
      parent.children.push(token.text);
    } else if (token.type === 'open') {
      const { name, tag, isEmpty } = token;
      const element: MarkupElement = { name, attributes: readAttributes(tag), children: [] };
      parent.children.push(element);
      if (!isEmpty && open.length < MAX_DEPTH) open.push(element);
    } else {
      // Also closes elements that somebody forgot to close.
      const depth = open.findLastIndex(({ name }) => name === token.name);
      if (depth > 0) open.length = depth;
    }
  }
  return root.children.find((child) => typeof child !== 'string') ?? null;
}

/** XML is UTF-8, unless a mark at its start says otherwise. The decoder removes the mark. */
export function decodeXml(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder().decode(bytes);
}

/** The names of U+00A0 to U+00FF, in this order. */
const LATIN_1_NAMES =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn ' +
  'sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave ' +
  'Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ' +
  'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN ' +
  'szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave ' +
  'iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc ' +
  'uuml yacute thorn yuml';

/** All others that XHTML knows, as `name character`. */
const OTHER_NAMES =
  'amp & lt < gt > quot " apos \' OElig Œ oelig œ Scaron Š scaron š Yuml Ÿ fnof ƒ circ ˆ tilde ˜ ' +
  'Alpha Α Beta Β Gamma Γ Delta Δ Epsilon Ε Zeta Ζ Eta Η Theta Θ Iota Ι Kappa Κ Lambda Λ Mu Μ Nu Ν ' +
  'Xi Ξ Omicron Ο Pi Π Rho Ρ Sigma Σ Tau Τ Upsilon Υ Phi Φ Chi Χ Psi Ψ Omega Ω alpha α beta β ' +
  'gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ omicron ο ' +
  'pi π rho ρ sigmaf ς sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω thetasym ϑ upsih ϒ piv ϖ ' +
  'ndash – mdash — lsquo ‘ rsquo ’ sbquo ‚ ldquo “ rdquo ” bdquo „ dagger † Dagger ‡ bull • ' +
  'hellip … permil ‰ prime ′ Prime ″ lsaquo ‹ rsaquo › oline ‾ frasl ⁄ euro € image ℑ weierp ℘ ' +
  'real ℜ trade ™ alefsym ℵ larr ← uarr ↑ rarr → darr ↓ harr ↔ crarr ↵ lArr ⇐ uArr ⇑ rArr ⇒ dArr ⇓ ' +
  'hArr ⇔ forall ∀ part ∂ exist ∃ empty ∅ nabla ∇ isin ∈ notin ∉ ni ∋ prod ∏ sum ∑ minus − lowast ∗ ' +
  'radic √ prop ∝ infin ∞ ang ∠ and ∧ or ∨ cap ∩ cup ∪ int ∫ there4 ∴ sim ∼ cong ≅ asymp ≈ ne ≠ ' +
  'equiv ≡ le ≤ ge ≥ sub ⊂ sup ⊃ nsub ⊄ sube ⊆ supe ⊇ oplus ⊕ otimes ⊗ perp ⊥ sdot ⋅ lceil ⌈ ' +
  'rceil ⌉ lfloor ⌊ rfloor ⌋ lang ⟨ rang ⟩ loz ◊ spades ♠ clubs ♣ hearts ♥ diams ♦';

const ENTITIES = new Map<string, string>([
  ...LATIN_1_NAMES.split(' ').map((name, index): [string, string] => [
    name,
    String.fromCharCode(0xa0 + index),
  ]),
  ...Array.from(
    OTHER_NAMES.matchAll(/(\S+) (\S+)/g),
    ([, name = '', char = '']): [string, string] => [name, char],
  ),
  // Cannot be seen in a list.
  ['ensp', '\u2002'],
  ['emsp', '\u2003'],
  ['thinsp', '\u2009'],
  ['zwnj', '\u200c'],
  ['zwj', '\u200d'],
  ['lrm', '\u200e'],
  ['rlm', '\u200f'],
]);

function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, decimal, hex, name) => {
    if (name !== undefined) return ENTITIES.get(name as string) ?? match;
    const code = decimal ? Number(decimal) : parseInt(hex as string, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}
