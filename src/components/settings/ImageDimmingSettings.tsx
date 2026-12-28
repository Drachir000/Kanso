import { SliderField } from '@/components/common/SliderField';
import { Switch } from '@/components/common/Switch';
import { DIMMING_RANGE } from '@/core/image-dimming';
import { formatPercent } from '@/core/reading-progress';
import { useSettingsStore } from '@/store/settings-store';

/** Belongs below the themes, since it depends on them. */
export function ImageDimmingSettings() {
  const { imageDimming, change, adjust } = useSettingsStore();
  return (
    <div className="mt-5">
      <Switch
        label="Dim images in dark themes"
        checked={imageDimming.dimImagesInDarkMode}
        onChange={(dimImagesInDarkMode) =>
          void change('imageDimming', { ...imageDimming, dimImagesInDarkMode })
        }
      />
      {imageDimming.dimImagesInDarkMode && (
        <SliderField
          label="Image Brightness"
          range={DIMMING_RANGE}
          value={imageDimming.strength}
          format={(value) => formatPercent(value * 100)}
          onChange={(strength) => adjust('imageDimming', { ...imageDimming, strength })}
        />
      )}
      <p className="text-xs text-muted">Images that you open in full screen are never dimmed.</p>
    </div>
  );
}
