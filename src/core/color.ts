/** Colours as `#rrggbb` in lower case, the only notation that Kanso stores. */

const SHORT = /^#?([\da-f])([\da-f])([\da-f])$/i;
const LONG = /^#?([\da-f]{6})$/i;

/** Accepts `#abc`, `#aabbcc` and both without `#`. Null for everything else. */
export function normalizeHex(input: string): string | null {
  const text = input.trim();
  const long = LONG.exec(text)?.[1];
  if (long) return `#${long.toLowerCase()}`;
  const [, r, g, b] = SHORT.exec(text) ?? [];
  return r && g && b ? `#${r}${r}${g}${g}${b}${b}`.toLowerCase() : null;
}

type Rgb = readonly [number, number, number];

function toRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function combine(first: string, second: string, mix: (a: number, b: number) => number): string {
  const a = toRgb(first);
  const b = toRgb(second);
  const channel = (index: 0 | 1 | 2) =>
    Math.round(mix(a[index], b[index])).toString(16).padStart(2, '0');
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

/** `share` is how much of `second` is in the result, 0..1. */
export const mixColors = (first: string, second: string, share: number): string =>
  combine(first, second, (a, b) => a * (1 - share) + b * share);

/** The blend modes `multiply` and `screen` of CSS. */
export const multiplyColors = (first: string, second: string): string =>
  combine(first, second, (a, b) => (a * b) / 255);

export const screenColors = (first: string, second: string): string =>
  combine(first, second, (a, b) => 255 - ((255 - a) * (255 - b)) / 255);

/** Relative luminance as defined by WCAG: 0 is black, 1 is white. */
export function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio as defined by WCAG, from 1 (the same) to 21 (black on white). */
export function contrast(first: string, second: string): number {
  const [dark, light] = [luminance(first), luminance(second)].sort((a, b) => a - b) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}

/** Whether white text is easier to read on this colour than black text. */
export function isDarkColor(hex: string): boolean {
  return contrast(hex, '#ffffff') > contrast(hex, '#000000');
}
