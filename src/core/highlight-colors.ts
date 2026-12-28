import { contrast, mixColors, multiplyColors, screenColors } from './color';
import { READABLE_CONTRAST, type ResolvedTheme } from './themes';

/** In the order of the buttons. The database refuses every other name (SPEC.md §3). */
export const HIGHLIGHT_COLORS = ['amber', 'green', 'blue', 'pink', 'purple'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export const HIGHLIGHT_COLOR_NAMES: Readonly<Record<HighlightColor, string>> = {
  amber: 'Amber',
  green: 'Green',
  blue: 'Blue',
  pink: 'Pink',
  purple: 'Purple',
};

export const isHighlightColor = (value: unknown): value is HighlightColor =>
  HIGHLIGHT_COLORS.some((color) => color === value);

export interface HighlightTokens {
  /** What is laid over the text, with the blend mode of the palette. */
  readonly fill: string;
  /** Clearly visible next to the text of the app, for buttons and markers. */
  readonly accent: string;
}

export interface HighlightPalette {
  /**
   * `multiply` only darkens and `screen` only lightens. The background takes on the colour while
   * the text stays almost as it is, although the highlight lies on top of both.
   */
  readonly blendMode: 'multiply' | 'screen';
  readonly colors: Readonly<Record<HighlightColor, HighlightTokens>>;
}

type Appearance = 'light' | 'dark';

const TOKENS: Readonly<Record<Appearance, Readonly<Record<HighlightColor, HighlightTokens>>>> = {
  light: {
    amber: { fill: '#ffe08a', accent: '#b07a00' },
    green: { fill: '#bfe8b4', accent: '#3d8b37' },
    blue: { fill: '#b5dcfa', accent: '#2878b8' },
    pink: { fill: '#ffc6d6', accent: '#c8446f' },
    purple: { fill: '#dccbfb', accent: '#7f56c5' },
  },
  dark: {
    amber: { fill: '#5a4200', accent: '#e8b84a' },
    green: { fill: '#1d4a1f', accent: '#7cc576' },
    blue: { fill: '#12436b', accent: '#6db3ea' },
    pink: { fill: '#66203c', accent: '#f08cac' },
    purple: { fill: '#432a75', accent: '#b795f0' },
  },
};

const NEUTRAL = { multiply: '#ffffff', screen: '#000000' } as const;
const BLEND = { multiply: multiplyColors, screen: screenColors } as const;

/** What a highlighted background and the text on it look like. */
export function blendHighlight(
  { background, text }: { background: string; text: string },
  { blendMode }: Pick<HighlightPalette, 'blendMode'>,
  fill: string,
): { background: string; text: string } {
  const blend = BLEND[blendMode];
  return { background: blend(background, fill), text: blend(text, fill) };
}

/** What WCAG asks for symbols and borders. */
const VISIBLE_CONTRAST = 3;
const STEPS = 10;

/** Moves a colour towards another one, but only until it is good enough. */
function adjust(from: string, to: string, isGoodEnough: (color: string) => boolean): string {
  for (let step = 0; step < STEPS; step += 1) {
    const color = mixColors(from, to, step / STEPS);
    if (isGoodEnough(color)) return color;
  }
  return to;
}

/** The colours for a theme. They only change on chosen colours with too little contrast. */
export function highlightPalette({ app, book, isDark }: ResolvedTheme): HighlightPalette {
  const blendMode = isDark ? 'screen' : 'multiply';
  // Highlights cannot make a text readable that was not readable before.
  const target = Math.min(READABLE_CONTRAST, contrast(book.background, book.text));

  const isReadable = (fill: string) => {
    const { background, text } = blendHighlight(book, { blendMode }, fill);
    return contrast(background, text) >= target;
  };
  const isVisible = (accent: string) =>
    [app.background, app.surface].every((color) => contrast(accent, color) >= VISIBLE_CONTRAST);
  const fitToTheme = ({ fill, accent }: HighlightTokens): HighlightTokens => ({
    fill: adjust(fill, NEUTRAL[blendMode], isReadable),
    accent: adjust(accent, app.text, isVisible),
  });

  const { amber, green, blue, pink, purple } = TOKENS[isDark ? 'dark' : 'light'];
  return {
    blendMode,
    colors: {
      amber: fitToTheme(amber),
      green: fitToTheme(green),
      blue: fitToTheme(blue),
      pink: fitToTheme(pink),
      purple: fitToTheme(purple),
    },
  };
}
