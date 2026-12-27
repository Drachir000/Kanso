import { z } from 'zod';
import { PUBLISHER_FONT } from './typography';

export const FONT_FORMATS = ['ttf', 'otf', 'woff2'] as const;
export type FontFormat = (typeof FONT_FORMATS)[number];

/** A font that the reader imported. */
export interface CustomFont {
  /** Derived from the content, so the same file always gets the same id. */
  readonly id: string;
  readonly displayName: string;
  readonly filePath: string;
  readonly format: FontFormat;
  /** Whether one file contains all weights. */
  readonly isVariable: boolean;
  readonly addedAt: number;
}

const customFontSchema = z.object({
  id: z.string().regex(/^[a-z\d-]+$/),
  displayName: z.string().min(1),
  filePath: z.string().min(1),
  format: z.enum(FONT_FORMATS),
  isVariable: z.boolean().catch(false),
  addedAt: z.number().catch(0),
});

/** Drops entries that cannot be used, and keeps the others. */
export const customFontsSchema = z
  .array(z.unknown())
  .transform((entries): readonly CustomFont[] =>
    entries.flatMap((entry) => customFontSchema.safeParse(entry).data ?? []),
  );

/** Value of `TypographyPreset.fontFamily` for an imported font. */
export const customFontValue = ({ id }: Pick<CustomFont, 'id'>): string => `custom:${id}`;

/** Name of an imported font in style sheets. The reader's own name for it could contain anything. */
export const customFontFamily = ({ id }: Pick<CustomFont, 'id'>): string => `kanso-font-${id}`;

/**
 * Fonts of the system for Japanese. Android and desktops name them differently, and the generic
 * family at the end picks the right one where none of the names is known.
 */
export const MINCHO = `'Noto Serif CJK JP', 'Hiragino Mincho ProN', 'Yu Mincho', 'MS PMincho', serif`;
const GOTHIC = `'Noto Sans CJK JP', 'Hiragino Sans', 'Yu Gothic', 'Meiryo', sans-serif`;

export interface FontChoice {
  /** Value of `TypographyPreset.fontFamily`. */
  readonly value: string;
  readonly name: string;
  /** CSS font stack. Null leaves the fonts of the book alone. */
  readonly stack: string | null;
}

/** The first three come with the app. The families are defined by their Fontsource packages. */
export const BUILT_IN_FONTS: readonly FontChoice[] = [
  { value: PUBLISHER_FONT, name: 'Publisher', stack: null },
  { value: 'literata', name: 'Literata', stack: `'Literata Variable', ${MINCHO}` },
  { value: 'source-serif', name: 'Source Serif', stack: `'Source Serif 4 Variable', ${MINCHO}` },
  {
    value: 'atkinson',
    name: 'Atkinson Hyperlegible',
    stack: `'Atkinson Hyperlegible Next Variable', ${GOTHIC}`,
  },
  { value: 'mincho', name: 'Mincho 明朝', stack: MINCHO },
  { value: 'gothic', name: 'Gothic ゴシック', stack: GOTHIC },
];

export function toFontChoice(font: CustomFont): FontChoice {
  return {
    value: customFontValue(font),
    name: font.displayName,
    stack: `'${customFontFamily(font)}', ${MINCHO}`,
  };
}

/** Null for the publisher's fonts, and also for a font that does not exist any more. */
export function fontStackFor(value: string, customFonts: readonly CustomFont[]): string | null {
  const choices = [...BUILT_IN_FONTS, ...customFonts.map(toFontChoice)];
  return choices.find((choice) => choice.value === value)?.stack ?? null;
}

/** `ShipporiMincho-Regular.ttf` becomes `ShipporiMincho Regular`. */
export function fontNameFromFile(filename: string): string {
  const name = filename
    .replace(/^.*[\\/]/, '')
    .replace(/\.[a-z\d]+$/i, '')
    .replace(/[-_\s]+/g, ' ')
    .trim();
  return name || 'Imported font';
}
