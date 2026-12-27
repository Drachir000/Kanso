import type { CSSProperties } from 'react';
import {
  DEFAULT_CUSTOM_THEME,
  resolveTheme,
  THEME_COLOR_NAMES,
  THEME_IDS,
  type ThemeColorName,
  type ThemeId,
} from '@/core/themes';
import { useSettingsStore } from '@/store/settings-store';
import { ColorField } from './ColorField';
import { themeVariables } from './theme-variables';

const THEME_NAMES: Readonly<Record<ThemeId, string>> = {
  paper: 'Paper Light',
  sepia: 'Warm Sepia',
  dark: 'Dark Gray',
  oled: 'OLED Black',
  custom: 'Custom',
};

const COLOR_NAMES: Readonly<Record<ThemeColorName, string>> = {
  background: 'Background',
  text: 'Text',
  link: 'Links',
  highlight: 'Highlight',
};

/** Picks the theme of the app and all books, and edits the custom one. */
export function ThemePicker() {
  const theme = useSettingsStore((state) => state.theme);
  const customTheme = useSettingsStore((state) => state.customTheme);
  const change = useSettingsStore((state) => state.change);

  return (
    <>
      <fieldset>
        <legend className="text-sm font-medium">Theme</legend>
        <div className="mt-2 grid grid-cols-5 gap-2">
          {THEME_IDS.map((id) => {
            const resolved = resolveTheme(id, customTheme);
            const style: CSSProperties = {
              ...themeVariables(resolved),
              background: resolved.book.background,
              color: resolved.book.text,
            };
            return (
              <label key={id} className="cursor-pointer text-center">
                <input
                  type="radio"
                  name="theme"
                  value={id}
                  checked={theme === id}
                  onChange={() => void change('theme', id)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden
                  className="block rounded-lg outline-offset-2 outline-accent peer-checked:outline-2 peer-focus-visible:outline-4"
                >
                  <span
                    style={style}
                    className="grid h-14 place-items-center rounded-lg border border-line font-serif text-xl"
                  >
                    Aa
                  </span>
                </span>
                <span className="mt-1.5 block text-xs leading-tight">{THEME_NAMES[id]}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {theme === 'custom' && <CustomThemeEditor />}
    </>
  );
}

function CustomThemeEditor() {
  const colors = useSettingsStore((state) => state.customTheme);
  const adjust = useSettingsStore((state) => state.adjust);
  const change = useSettingsStore((state) => state.change);

  return (
    <fieldset className="mt-5 space-y-2">
      <legend className="mb-2 text-sm font-medium">Custom Colors</legend>
      {THEME_COLOR_NAMES.map((name) => (
        <ColorField
          key={name}
          label={COLOR_NAMES[name]}
          value={colors[name]}
          onChange={(color) => adjust('customTheme', { ...colors, [name]: color })}
        />
      ))}
      <button
        type="button"
        onClick={() => void change('customTheme', DEFAULT_CUSTOM_THEME)}
        className="min-h-11 w-full cursor-pointer rounded-lg border border-line text-sm"
      >
        Reset Colors
      </button>
    </fieldset>
  );
}
