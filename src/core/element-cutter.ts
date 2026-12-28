/** Far more than any element or header needs. */
const MAX_WAITING_CHARS = 16_000_000;

/**
 * Cuts all elements with one name out of an XML file. The file arrives in pieces, because some
 * dictionaries are larger than any text can be. Elements must not contain others of the same name.
 */
export class ElementCutter {
  private readonly opening: string;
  private readonly closing: string;
  /** What has arrived after the last complete element. */
  private waiting = '';
  private before: string | null = null;

  constructor(name: string) {
    this.opening = `<${name}`;
    this.closing = `</${name}>`;
  }

  /** Everything in front of the first element. Empty until that is complete. */
  get head(): string {
    return this.before ?? '';
  }

  /** The elements that are complete with this piece. */
  *push(piece: string): Generator<string> {
    const text = this.waiting + piece;
    let position = 0;
    for (;;) {
      const start = this.findOpening(text, position);
      const end = start < 0 ? -1 : text.indexOf(this.closing, start);
      if (end < 0) break;
      this.before ??= text.slice(0, start);
      position = end + this.closing.length;
      yield text.slice(start, position);
    }
    this.waiting = text.slice(position);
    if (this.waiting.length > MAX_WAITING_CHARS) {
      throw new Error(`Found no end of ${this.opening}>`);
    }
  }

  /** Not `<entryFree>` when looking for `<entry>`. */
  private findOpening(text: string, from: number): number {
    let start = text.indexOf(this.opening, from);
    while (start >= 0 && !/^[\s>]?$/.test(text.charAt(start + this.opening.length))) {
      start = text.indexOf(this.opening, start + 1);
    }
    return start;
  }
}
