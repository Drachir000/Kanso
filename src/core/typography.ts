import { z } from 'zod';
import type { TextLayout } from './reading-mode';
import type { BookFormat } from './types';

/**
 * What a preset belongs to: a kind of book and the direction of its text. `comic` is reserved, so
 * comics can get their own preset under the same scheme of keys. It has no typography.
 */
export const PRESET_PROFILES = ['epub:horizontal', 'epub:vertical-rl', 'comic'] as const;
export type PresetProfile = (typeof PRESET_PROFILES)[number];
export type TextProfile = Exclude<PresetProfile, 'comic'>;

const COMIC_FORMATS: readonly BookFormat[] = ['cbz', 'cbr', 'cb7'];

/**
 * All formats with text share the same presets. Pass the layout that a book should have, not the
 * one on screen: a vertical book keeps its preset while scrolling shows it in horizontal lines.
 */
export function textProfileFor(layout: TextLayout): TextProfile {
  return layout === 'vertical-rl' ? 'epub:vertical-rl' : 'epub:horizontal';
}

export function profileFor(format: BookFormat, layout: TextLayout): PresetProfile {
  return COMIC_FORMATS.includes(format) ? 'comic' : textProfileFor(layout);
}

/** Key of a preset in `app_settings`. */
export type PresetKey = `preset:${TextProfile}`;
export const presetKey = <P extends TextProfile>(profile: P): `preset:${P}` => `preset:${profile}`;

export const TEXT_ALIGNMENTS = ['publisher', 'left', 'justify'] as const;
export type TextAlignment = (typeof TEXT_ALIGNMENTS)[number];

/** Null means: as the publisher made it. */
export interface TypographyPreset {
  /** `publisher`, the id of a bundled font, or `custom:<id>` for an imported one. */
  readonly fontFamily: string;
  /** Size of normal text in CSS pixels. Everything else in a book is relative to it. */
  readonly fontSize: number;
  readonly fontWeight: number | null;
  /** Relative to the font size. */
  readonly lineHeight: number | null;
  /** In em. */
  readonly letterSpacing: number;
  /** In em. */
  readonly paragraphSpacing: number | null;
  /** In CSS pixels, on top of the space for the camera cutout and the line with the progress. */
  readonly marginTop: number;
  readonly marginBottom: number;
  /** Left and right. */
  readonly marginSide: number;
  readonly textAlign: TextAlignment;
  readonly hyphenation: boolean;
}

export interface NumberRange {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

const MARGIN: NumberRange = { min: 0, max: 96, step: 4 };

export const TYPOGRAPHY_RANGES = {
  fontSize: { min: 10, max: 40, step: 1 },
  fontWeight: { min: 300, max: 700, step: 50 },
  lineHeight: { min: 1, max: 2.6, step: 0.05 },
  letterSpacing: { min: -0.05, max: 0.3, step: 0.01 },
  paragraphSpacing: { min: 0, max: 3, step: 0.1 },
  marginTop: MARGIN,
  marginBottom: MARGIN,
  marginSide: MARGIN,
} as const satisfies Partial<Record<keyof TypographyPreset, NumberRange>>;

export const PUBLISHER_FONT = 'publisher';

const HORIZONTAL: TypographyPreset = {
  fontFamily: PUBLISHER_FONT,
  fontSize: 16,
  fontWeight: null,
  lineHeight: null,
  letterSpacing: 0,
  paragraphSpacing: null,
  marginTop: 16,
  marginBottom: 0,
  marginSide: 28,
  textAlign: 'publisher',
  hyphenation: false,
};

export const DEFAULT_PRESETS: Readonly<Record<TextProfile, TypographyPreset>> = {
  'epub:horizontal': HORIZONTAL,
  // Furigana is half as large as the text, so that has to be a little larger to stay legible.
  'epub:vertical-rl': {
    ...HORIZONTAL,
    fontSize: 18,
    marginTop: 24,
    marginBottom: 16,
    marginSide: 20,
  },
};

const FONT_ID = /^(?:[a-z][a-z\d-]*|custom:[a-z\d-]+)$/;

/** Numbers out of range are moved into it. Anything else that is unusable gets its default. */
export function presetSchema(profile: TextProfile) {
  const defaults = DEFAULT_PRESETS[profile];
  const within = ({ min, max }: NumberRange) =>
    z.number().transform((value) => Math.min(max, Math.max(min, value)));
  const ranges = TYPOGRAPHY_RANGES;
  return z.object({
    fontFamily: z.string().regex(FONT_ID).catch(defaults.fontFamily),
    fontSize: within(ranges.fontSize).catch(defaults.fontSize),
    fontWeight: within(ranges.fontWeight).nullable().catch(defaults.fontWeight),
    lineHeight: within(ranges.lineHeight).nullable().catch(defaults.lineHeight),
    letterSpacing: within(ranges.letterSpacing).catch(defaults.letterSpacing),
    paragraphSpacing: within(ranges.paragraphSpacing).nullable().catch(defaults.paragraphSpacing),
    marginTop: within(ranges.marginTop).catch(defaults.marginTop),
    marginBottom: within(ranges.marginBottom).catch(defaults.marginBottom),
    marginSide: within(ranges.marginSide).catch(defaults.marginSide),
    textAlign: z.enum(TEXT_ALIGNMENTS).catch(defaults.textAlign),
    hyphenation: z.boolean().catch(defaults.hyphenation),
  });
}
