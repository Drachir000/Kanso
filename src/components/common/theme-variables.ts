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
