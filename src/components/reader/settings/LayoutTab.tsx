import { ChoiceGroup } from '@/components/common/ChoiceGroup';
import { SliderField } from '@/components/common/SliderField';
import { Switch } from '@/components/common/Switch';
import {
  presetKey,
  TYPOGRAPHY_RANGES,
  type TextAlignment,
  type TextProfile,
} from '@/core/typography';
import { useSettingsStore } from '@/store/settings-store';
import { PresetFields } from './PresetFields';

const MARGINS = [
  { key: 'marginTop', label: 'Top Margin' },
  { key: 'marginBottom', label: 'Bottom Margin' },
  { key: 'marginSide', label: 'Side Margins' },
] as const;

const ALIGNMENTS: { value: TextAlignment; label: string }[] = [
  { value: 'publisher', label: 'Publisher' },
  { value: 'left', label: 'Left' },
  { value: 'justify', label: 'Justified' },
];

export function LayoutTab({ profile, disabled }: { profile: TextProfile; disabled: boolean }) {
  const preset = useSettingsStore((state) => state[presetKey(profile)]);
  const { adjustPreset, changePreset, resetPreset } = useSettingsStore.getState();

  return (
    <PresetFields profile={profile} disabled={disabled}>
      {MARGINS.map(({ key, label }) => (
        <SliderField
          key={key}
          label={label}
          range={TYPOGRAPHY_RANGES[key]}
          value={preset[key]}
          format={(value) => `${value} px`}
          onChange={(value) => adjustPreset(profile, { [key]: value })}
        />
      ))}
      <ChoiceGroup
        label="Text Alignment"
        options={ALIGNMENTS}
        value={preset.textAlign}
        onChange={(textAlign) => void changePreset(profile, { textAlign })}
      />
      <Switch
        label="Hyphenation"
        checked={preset.hyphenation}
        onChange={(hyphenation) => void changePreset(profile, { hyphenation })}
      />
      <button
        type="button"
        onClick={() => void resetPreset(profile)}
        className="min-h-11 w-full cursor-pointer rounded-lg border border-line text-sm"
      >
        Reset Profile Defaults
      </button>
    </PresetFields>
  );
}
