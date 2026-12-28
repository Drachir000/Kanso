import { HIGHLIGHT_COLORS, highlightPalette } from '@/core/highlight-colors';
import type { ResolvedTheme } from '@/core/themes';

/** Turns a theme into the CSS variables that the whole app is coloured with. */
export function themeVariables({ app }: ResolvedTheme): Record<`--kanso-${string}`, string> {
  return {
    '--kanso-bg': app.background,
    '--kanso-surface': app.surface,
    '--kanso-text': app.text,
    '--kanso-muted': app.muted,
    '--kanso-border': app.border,
    '--kanso-accent': app.accent,
  };
}

/**
 * The colours of highlights. The engine lays them over the pages, and the notebook uses them as
 * well. They reach the pages by inheritance, so a new theme needs nothing else.
 */
export function highlightVariables(
  theme: ResolvedTheme,
): Record<`--kanso-highlight-${string}`, string> {
  const { blendMode, colors } = highlightPalette(theme);
  return {
    '--kanso-highlight-blend': blendMode,
    ...Object.fromEntries(
      HIGHLIGHT_COLORS.flatMap((color) => [
        [`--kanso-highlight-${color}`, colors[color].fill],
        [`--kanso-highlight-${color}-accent`, colors[color].accent],
      ]),
    ),
  };
}
