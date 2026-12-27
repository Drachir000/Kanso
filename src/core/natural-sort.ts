/**
 * Compares names the way people number them: `page2` comes before `page10`.
 *
 * Uses no `Intl.Collator` and no `localeCompare()`, because their results depend on the language and
 * the version of the system. The same archive must have the same pages everywhere.
 */
export function naturalCompare(a: string, b: string): number {
  const left = split(a);
  const right = split(b);
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const order = compareParts(left[index] ?? '', right[index] ?? '');
    if (order !== 0) return order;
  }
  // Names that only differ in case, width or leading zeros still need a fixed order.
  return left.length - right.length || compareText(a, b);
}

/**
 * Compares paths in an archive folder by folder. Loose files come before the folders next to them,
 * because they usually are the cover.
 */
export function comparePaths(a: string, b: string): number {
  const left = a.split('/');
  const right = b.split('/');
  for (let depth = 0; ; depth += 1) {
    const isFile = depth === left.length - 1;
    const isOtherFile = depth === right.length - 1;
    if (isFile !== isOtherFile) return isFile ? -1 : 1;
    const order = naturalCompare(left[depth] ?? '', right[depth] ?? '');
    if (order !== 0 || isFile) return order;
  }
}

/** Numbers and the text between them. NFKC turns full-width digits into normal ones. */
const split = (name: string): string[] =>
  name
    .normalize('NFKC')
    .toLowerCase()
    .match(/\d+|\D+/g) ?? [];

const isNumber = (part: string) => /^\d/.test(part);

function compareParts(a: string, b: string): number {
  if (!isNumber(a) || !isNumber(b)) return compareText(a, b);
  // As text, because long numbers such as time stamps do not fit into a JavaScript number.
  const left = a.replace(/^0+(?=\d)/, '');
  const right = b.replace(/^0+(?=\d)/, '');
  return left.length - right.length || compareText(left, right);
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
