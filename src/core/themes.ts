import { z } from 'zod';
import { contrast, isDarkColor, mixColors, normalizeHex } from './color';

/** The colours that a reader can choose freely. */
export const THEME_COLOR_NAMES = ['background', 'text', 'link', 'highlight'] as const;
export type ThemeColorName = (typeof THEME_COLOR_NAMES)[number];
export type ThemeColors = Readonly<Record<ThemeColorName, string>>;

export const BUILT_IN_THEME_IDS = ['paper', 'sepia', 'dark', 'oled'] as const;
type BuiltInThemeId = (typeof BUILT_IN_THEME_IDS)[number];

export const THEME_IDS = [...BUILT_IN_THEME_IDS, 'custom'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

/** Colours of the app around the book. */
export interface AppColors {
  readonly background: string;
  readonly surface: string;
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly accent: string;
}

export interface ResolvedTheme {
  readonly id: ThemeId;
  /** Exactly as chosen, for the pages of the book. */
  readonly book: ThemeColors;
  readonly app: AppColors;
  readonly isDark: boolean;
  /** Opacity of dimmed furigana, 0..1. */
  readonly furiganaDim: number;
  /** Whether the colours of the book itself give way, instead of only its background. */
  readonly replacesBookColors: boolean;
}

const BUILT_IN: Readonly<Record<BuiltInThemeId, { app: AppColors; highlight: string }>> = {
  paper: {
    app: {
      background: '#faf8f4',
      surface: '#ffffff',
      text: '#211f1b',
      muted: '#6b665c',
      border: '#ddd8cd',
      accent: '#8a3b26',
    },
    highlight: '#f3dc97',
  },
  sepia: {
    app: {
      background: '#f1e4cb',
      surface: '#f8eeda',
      text: '#44331f',
      muted: '#735d40',
      border: '#d8c5a2',
      accent: '#8c3f1d',
    },
    highlight: '#e6c67f',
  },
  dark: {
    app: {
      background: '#1d1e20',
      surface: '#292b2e',
      text: '#dcdad5',
      muted: '#a09d96',
      border: '#3c3f43',
      accent: '#e0977c',
    },
    highlight: '#5a4a1f',
  },
  oled: {
    app: {
      background: '#000000',
      surface: '#0f0f10',
      text: '#d2cfc9',
      muted: '#96938c',
      border: '#2a2a2c',
      accent: '#e0977c',
    },
    highlight: '#4d3f19',
  },
};

export const DEFAULT_CUSTOM_THEME: ThemeColors = {
  background: '#e3eadf',
  text: '#1f2a20',
  link: '#2a6048',
  highlight: '#f0d77c',
};

const colorSchema = (fallback: string) =>
  z
    .string()
    .transform((value) => normalizeHex(value) ?? fallback)
    .catch(fallback);

/** An unusable colour falls back to its default without affecting the other three. */
export const customThemeSchema = z.object({
  background: colorSchema(DEFAULT_CUSTOM_THEME.background),
  text: colorSchema(DEFAULT_CUSTOM_THEME.text),
  link: colorSchema(DEFAULT_CUSTOM_THEME.link),
  highlight: colorSchema(DEFAULT_CUSTOM_THEME.highlight),
});

/** The minimum for normal text according to WCAG. */
export const READABLE_CONTRAST = 4.5;

export function resolveTheme(id: ThemeId, custom: ThemeColors): ResolvedTheme {
  if (id === 'custom') {
    const isDark = isDarkColor(custom.background);
    return {
      id,
      book: custom,
      app: deriveAppColors(custom),
      isDark,
      furiganaDim: dimFor(isDark),
      replacesBookColors: true,
    };
  }

  const { app, highlight } = BUILT_IN[id];
  const isDark = isDarkColor(app.background);
  return {
    id,
    book: { background: app.background, text: app.text, link: app.accent, highlight },
    app,
    isDark,
    furiganaDim: dimFor(isDark),
    // Books often set black text or white boxes, which would be unreadable or glaring.
    replacesBookColors: isDark,
  };
}

const dimFor = (isDark: boolean) => (isDark ? 0.45 : 0.4);

/**
 * The app follows the chosen colours as long as it stays usable. A book may well have grey text on
 * grey, but nobody could find the setting to undo that if the app had it, too.
 */
function deriveAppColors({ background, text: chosenText, link }: ThemeColors): AppColors {
  const strongest = isDarkColor(background) ? '#ffffff' : '#000000';
  const text = contrast(background, chosenText) >= READABLE_CONTRAST ? chosenText : strongest;
  const muted = mixColors(background, text, 0.72);
  return {
    background,
    surface: mixColors(background, text, 0.07),
    text,
    muted: contrast(background, muted) >= READABLE_CONTRAST ? muted : text,
    border: mixColors(background, text, 0.2),
    accent: contrast(background, link) >= 3 ? link : text,
  };
}
