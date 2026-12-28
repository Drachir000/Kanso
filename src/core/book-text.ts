/** Turns the loosely typed metadata found in ebook files into plain text. */

const UNKNOWN_LANGUAGE = 'unknown';

const LEADING_ARTICLES: Readonly<Record<string, RegExp>> = {
  en: /^(?:the|an?)\s+/,
  de: /^(?:der|die|das|ein|eine)\s+/,
};

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Key for ordering titles: ignores case, full-width variants, surrounding punctuation and a
 * leading article in the language of the book.
 */
export function normalizeSortTitle(title: string, language = UNKNOWN_LANGUAGE): string {
  const plain = collapse(title.normalize('NFKC').toLowerCase()).replace(/^[^\p{L}\p{N}]+/u, '');
  const article = LEADING_ARTICLES[language.slice(0, 2).toLowerCase()];
  const withoutArticle = article ? plain.replace(article, '') : plain;
  return withoutArticle || collapse(title);
}

/** Cuts a text to at most `maxLength` characters, the ellipsis included. */
export function shorten(text: string, maxLength: number): string {
  const characters = Array.from(text);
  if (characters.length <= maxLength) return text;
  return `${characters
    .slice(0, maxLength - 1)
    .join('')
    .trimEnd()}…`;
}

/** Accepts `"Title"` as well as one name per language, such as `{ ja: "草枕", en: "Kusamakura" }`. */
export function pickText(value: unknown): string {
  if (typeof value === 'string') return collapse(value);
  if (typeof value !== 'object' || value === null) return '';
  const first = Object.values(value).find((entry) => typeof entry === 'string');
  return typeof first === 'string' ? collapse(first) : '';
}

/** Accepts one contributor or a list. Each is a name or an object with a `name`. */
export function joinContributors(value: unknown): string {
  const contributors: unknown[] = Array.isArray(value) ? value : [value];
  return contributors
    .map((entry) =>
      typeof entry === 'object' && entry !== null && 'name' in entry
        ? pickText(entry.name)
        : pickText(entry),
    )
    .filter((name) => name !== '')
    .join(', ');
}

/** Accepts one language tag or a list, whose first entry is the main language. */
export function pickLanguage(value: unknown): string {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  const tag = typeof first === 'string' ? first.trim() : '';
  return tag === '' || tag.toLowerCase() === 'und' ? UNKNOWN_LANGUAGE : tag;
}

export function titleFromFilename(filename: string): string {
  const name = collapse(filename.replace(/\.[a-z\d]{1,5}$/i, '').replaceAll('_', ' '));
  return name || filename;
}
