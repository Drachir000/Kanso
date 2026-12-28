/** Not allowed in file names on Windows or Android, or invisible. */
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARACTERS = /[\\/:*?"<>|\x00-\x1f\x7f]/g;

/** Android allows 255 bytes, and a Japanese character takes three. */
const MAX_TITLE_LENGTH = 70;

export const replaceUnsafeCharacters = (name: string): string =>
  name.replace(UNSAFE_CHARACTERS, '_');

const twoDigits = (value: number) => String(value).padStart(2, '0');

/** Such as `2026-12-28` and `143005`. */
function localDateAndTime(date: Date): [day: string, time: string] {
  const day = [date.getFullYear(), twoDigits(date.getMonth() + 1), twoDigits(date.getDate())];
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(twoDigits);
  return [day.join('-'), time.join('')];
}

/**
 * Name for a file about a book, such as `Kusamakura 2026-12-28 143005.md`. The local time in it
 * keeps an earlier file, which may have been edited since then.
 */
export function datedFileName(title: string, extension: string, date: Date): string {
  const [day, time] = localDateAndTime(date);
  const safe = Array.from(replaceUnsafeCharacters(title)).slice(0, MAX_TITLE_LENGTH).join('');
  // Windows drops dots at the end, and Android hides files that start with one.
  const stem = safe.replace(/^[\s.]+|[\s.]+$/g, '') || 'Book';
  return `${stem} ${day} ${time}.${extension}`;
}

/** Usually one backup per day is enough. The second name is for the days with more of them. */
export function backupFileNames(date: Date): { filename: string; alternativeFilename: string } {
  const [day, time] = localDateAndTime(date);
  const stem = `kanso-backup-${day}`;
  return { filename: `${stem}.json`, alternativeFilename: `${stem}-${time}.json` };
}
