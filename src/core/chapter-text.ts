/**
 * Turns the markup of a chapter into plain paragraphs with exact positions.
 *
 * It only sees a stream of opening tags, closing tags and text. The indexer produces that from the
 * file, the reader from the page on the screen. Because both use this code, a position means the
 * same place for both. The guard against spoilers depends on that.
 */

/** Text that is not part of the story. Readings above kanji would tear words apart. */
const IGNORED = new Set(
  'head title script style template rt rp rtc iframe object audio video'.split(' '),
);
/** Browsers show these on lines of their own. */
const BLOCKS = new Set(
  (
    'html body p h1 h2 h3 h4 h5 h6 li blockquote div section article aside header footer main nav ' +
    'ul ol dl dt dd table caption thead tbody tfoot tr td th figure figcaption pre address center ' +
    'form fieldset legend details summary hgroup'
  ).split(' '),
);
/** They have no contents, and HTML does not require a slash at their end. */
const EMPTY = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));
const LINE_BREAKS = new Set(['br', 'hr']);
const RUBY_PARTS = new Set(['rb', 'rt', 'rp', 'rtc']);

/** Soft hyphens, and characters without any width that joined or separate nothing visible. */
const INVISIBLE = '\\u00ad\\u200b\\u2060\\ufeff\\u0000';
const PIECES = new RegExp(`[${INVISIBLE}]+|(\\s+)|([^\\s${INVISIBLE}]+)`, 'g');

export interface TextOrigin<Source> {
  source: Source;
  /** Characters from the start of the text that was passed together with `source`. */
  position: number;
}

export interface Paragraph<Source = unknown> {
  /** Counted from 0 within the chapter. */
  paragraphIndex: number;
  /**
   * Where it starts within the text of the chapter, which consists of all paragraphs with one line
   * break between them. Counted like the length of a string.
   */
  charOffset: number;
  text: string;
  /** Where its first character comes from. */
  origin: TextOrigin<Source>;
}

/** A piece of the text that is exactly the same in its source. */
export interface TextRun<Source> extends TextOrigin<Source> {
  charOffset: number;
  length: number;
}

export interface ChapterText<Source> {
  paragraphs: Paragraph<Source>[];
  /** In reading order. */
  runs: TextRun<Source>[];
}

export class ChapterTextBuilder<Source> {
  private readonly paragraphs: Paragraph<Source>[] = [];
  private readonly runs: TextRun<Source>[] = [];
  private open: string[] = [];
  /** Position in `open` of the element that hides everything inside of it, or -1. */
  private hiddenBy = -1;
  private text = '';
  /** Where the current paragraph starts, or the next one if it is still empty. */
  private charOffset = 0;
  private origin: TextOrigin<Source> | null = null;
  /** Spaces only count once text follows in the same paragraph. */
  private space: TextOrigin<Source> | null = null;

  openElement(name: string): void {
    if (LINE_BREAKS.has(name) && this.hiddenBy < 0) this.endParagraph();
    if (EMPTY.has(name)) return;
    // HTML allows leaving out these closing tags.
    if (name === 'body') this.closeDownTo(0);
    if (RUBY_PARTS.has(name) && RUBY_PARTS.has(this.open.at(-1) ?? '')) {
      this.closeDownTo(this.open.length - 1);
    }
    this.open.push(name);
    if (this.hiddenBy >= 0) return;
    if (IGNORED.has(name)) this.hiddenBy = this.open.length - 1;
    else if (BLOCKS.has(name)) this.endParagraph();
  }

  /** Also closes what was opened inside of it and never closed. */
  closeElement(name: string): void {
    const depth = this.open.lastIndexOf(name);
    if (depth < 0) return;
    this.closeDownTo(depth);
    if (this.hiddenBy < 0 && BLOCKS.has(name)) this.endParagraph();
  }

  addText(data: string, source: Source): void {
    if (this.hiddenBy >= 0 || this.open.length === 0) return;
    for (const { 0: piece, 1: space, 2: visible, index } of data.matchAll(PIECES)) {
      if (space !== undefined) {
        if (this.text !== '') this.space ??= { source, position: index };
      } else if (visible !== undefined) {
        if (this.space) this.append(' ', this.space);
        this.space = null;
        this.append(piece, { source, position: index });
      }
    }
  }

  finish(): ChapterText<Source> {
    this.endParagraph();
    return { paragraphs: this.paragraphs, runs: this.runs };
  }

  private closeDownTo(depth: number): void {
    this.open.length = depth;
    if (this.hiddenBy >= depth) this.hiddenBy = -1;
  }

  private append(piece: string, origin: TextOrigin<Source>): void {
    this.origin ??= origin;
    const charOffset = this.charOffset + this.text.length;
    this.text += piece;
    const last = this.runs.at(-1);
    const continues =
      last?.source === origin.source &&
      last.position + last.length === origin.position &&
      last.charOffset + last.length === charOffset;
    if (last && continues) last.length += piece.length;
    else this.runs.push({ ...origin, charOffset, length: piece.length });
  }

  private endParagraph(): void {
    const { text, charOffset, origin } = this;
    this.space = null;
    if (text === '' || !origin) return;
    this.paragraphs.push({ paragraphIndex: this.paragraphs.length, charOffset, text, origin });
    this.charOffset = charOffset + text.length + 1;
    this.text = '';
    this.origin = null;
  }
}

/** The same rules for a single line, such as a search term. */
export function normalizeText(text: string): string {
  const builder = new ChapterTextBuilder<null>();
  builder.openElement('span');
  builder.addText(text, null);
  return builder.finish().paragraphs[0]?.text ?? '';
}

/** Where a character of the chapter comes from. Positions behind the end lead to its last one. */
export function findOrigin<Source>(
  runs: readonly TextRun<Source>[],
  charOffset: number,
): TextOrigin<Source> | null {
  // The last run that starts at or before the position. Line breaks belong to none.
  let low = 0;
  let high = runs.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((runs[middle]?.charOffset ?? 0) <= charOffset) low = middle + 1;
    else high = middle;
  }
  const run = runs[Math.max(low - 1, 0)];
  if (!run) return null;
  const within = Math.min(Math.max(charOffset - run.charOffset, 0), run.length - 1);
  return { source: run.source, position: run.position + within };
}
