import { Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { SliderField } from '@/components/common/SliderField';
import { BUILT_IN_FONTS, fontStackFor, toFontChoice, type FontChoice } from '@/core/fonts';
import {
  presetKey,
  PUBLISHER_FONT,
  TYPOGRAPHY_RANGES,
  type TextProfile,
  type TypographyPreset,
} from '@/core/typography';
import type { FontImportResult } from '@/services/font-service';
import { useReaderStore } from '@/store/reader-store';
import { useSettingsStore } from '@/store/settings-store';
import { PresetFields } from './PresetFields';

const em = (value: number) => `${value.toFixed(2)} em`;

export function TypographyTab({ profile, disabled }: { profile: TextProfile; disabled: boolean }) {
  const preset = useSettingsStore((state) => state[presetKey(profile)]);
  const adjustPreset = useSettingsStore((state) => state.adjustPreset);
  const adjust = (changes: Partial<TypographyPreset>) => adjustPreset(profile, changes);

  return (
    <PresetFields profile={profile} disabled={disabled}>
      <FontPicker profile={profile} selected={preset.fontFamily} />
      <SliderField
        label="Font Size"
        range={TYPOGRAPHY_RANGES.fontSize}
        value={preset.fontSize}
        format={(value) => `${value} px`}
        onChange={(fontSize) => adjust({ fontSize })}
      />
      <SliderField
        label="Font Weight"
        range={TYPOGRAPHY_RANGES.fontWeight}
        value={preset.fontWeight}
        neutral={400}
        format={String}
        onChange={(fontWeight) => adjust({ fontWeight })}
        onReset={() => adjust({ fontWeight: null })}
      />
      <SliderField
        label="Line Height"
        range={TYPOGRAPHY_RANGES.lineHeight}
        value={preset.lineHeight}
        neutral={1.5}
        format={(value) => value.toFixed(2)}
        onChange={(lineHeight) => adjust({ lineHeight })}
        onReset={() => adjust({ lineHeight: null })}
      />
      <SliderField
        label="Letter Spacing"
        range={TYPOGRAPHY_RANGES.letterSpacing}
        value={preset.letterSpacing}
        format={em}
        onChange={(letterSpacing) => adjust({ letterSpacing })}
      />
      <SliderField
        label="Paragraph Spacing"
        range={TYPOGRAPHY_RANGES.paragraphSpacing}
        value={preset.paragraphSpacing}
        neutral={1}
        format={em}
        onChange={(paragraphSpacing) => adjust({ paragraphSpacing })}
        onReset={() => adjust({ paragraphSpacing: null })}
      />
    </PresetFields>
  );
}

function FontPicker({ profile, selected }: { profile: TextProfile; selected: string }) {
  const customFonts = useSettingsStore((state) => state.customFonts);
  const changePreset = useSettingsStore((state) => state.changePreset);
  const importFont = useSettingsStore((state) => state.importFont);
  const deleteFont = useSettingsStore((state) => state.deleteFont);
  const fontFaces = useReaderStore((state) => state.fontFaces);
  const [result, setResult] = useState<FontImportResult | null>(null);
  const group = useId();
  // A font that does not exist any more is shown as what the book really uses.
  const current = fontStackFor(selected, customFonts) === null ? PUBLISHER_FONT : selected;

  const option = (font: FontChoice) => (
    <FontOption
      group={group}
      font={font}
      checked={font.value === current}
      onSelect={() => void changePreset(profile, { fontFamily: font.value })}
    />
  );

  return (
    <fieldset>
      {/* The previews are part of the app's own document, which does not know the fonts either. */}
      <style>{fontFaces}</style>
      <legend className="text-sm font-medium">Font</legend>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {BUILT_IN_FONTS.map((font) => (
          <div key={font.value}>{option(font)}</div>
        ))}
      </div>
      {customFonts.length > 0 && (
        <ul aria-label="Imported fonts" className="mt-2 space-y-2">
          {customFonts.map((font) => (
            <li key={font.id} className="flex items-center gap-1">
              <div className="min-w-0 grow">{option(toFontChoice(font))}</div>
              <button
                type="button"
                aria-label={`Delete ${font.displayName}`}
                title={`Delete ${font.displayName}`}
                onClick={() => {
                  setResult(null);
                  void deleteFont(font);
                }}
                className="-mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted hover:bg-surface"
              >
                <Trash2 aria-hidden size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => {
          setResult(null);
          void importFont().then(setResult, (error: unknown) => {
            console.error('Could not read the picked font', error);
            setResult({ status: 'failed', reason: 'invalid' });
          });
        }}
        className="mt-2 flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-line px-3 text-sm"
      >
        <Plus aria-hidden size={18} />
        Import Font (.ttf, .otf, .woff2)
      </button>
      {result?.status === 'failed' && (
        <p role="alert" className="mt-2 text-sm text-accent">
          {result.reason === 'invalid'
            ? 'This file can’t be used as a font. Pick a .ttf, .otf or .woff2 file.'
            : 'Couldn’t save the font. Try again.'}
        </p>
      )}
      {result?.status === 'imported' && (
        <p role="status" className="mt-2 text-sm text-muted">
          Added “{result.font.displayName}”.
        </p>
      )}
    </fieldset>
  );
}

/** Shows the name of a font in the font itself. */
function FontOption(props: {
  group: string;
  font: FontChoice;
  checked: boolean;
  onSelect: () => void;
}) {
  const { name, value, stack } = props.font;
  return (
    <label className="cursor-pointer">
      <input
        type="radio"
        name={props.group}
        value={value}
        checked={props.checked}
        onChange={props.onSelect}
        className="peer sr-only"
      />
      <span
        {...(stack !== null && { style: { fontFamily: stack } })}
        className="flex min-h-11 items-center rounded-lg bg-surface px-3 py-1 leading-tight outline-offset-0 outline-accent peer-checked:bg-ink peer-checked:text-bg peer-focus-visible:outline-3"
      >
        <span className="truncate">{name}</span>
      </span>
    </label>
  );
}
