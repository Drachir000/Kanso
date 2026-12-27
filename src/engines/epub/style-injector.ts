export interface BookColors {
  background: string;
  text: string;
  link: string;
  isDark: boolean;
}

/** Style sheet that is added after the book's own styles, so pages match the app's theme. */
export function buildBookStyles({ background, text, link, isDark }: BookColors): string {
  const base = `
html { color-scheme: ${isDark ? 'dark' : 'light'}; line-height: 1.5; }
html, body { background: ${background} !important; color: ${text} !important; }
a:any-link { color: ${link} !important; }`;
  // Books often set black text or white boxes, which would be unreadable or glaring here.
  const darkOnly = `
body * { color: inherit !important; background-color: transparent !important; }`;
  return isDark ? darkOnly + base : base;
}
