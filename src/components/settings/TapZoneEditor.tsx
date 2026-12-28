import { ChoiceGroup } from '@/components/common/ChoiceGroup';
import { Select } from '@/components/common/Select';
import {
  chosenActions,
  opensControls,
  TAP_REGIONS,
  tapRegionAt,
  tapZonesFor,
  type RegionAction,
  type RegionActions,
  type TapRegion,
  type TapZonePreset,
} from '@/core/tap-zones';
import { useSettingsStore } from '@/store/settings-store';

const PRESETS: readonly { value: TapZonePreset; label: string }[] = [
  { value: 'classic', label: 'Classic' },
  { value: 'one-handed-right', label: 'One-Handed Right' },
  { value: 'one-handed-left', label: 'One-Handed Left' },
  { value: 'top-bottom', label: 'Top & Bottom' },
  { value: 'custom', label: 'Your Own' },
];

const REGION_NAMES: Readonly<Record<TapRegion, string>> = {
  left: 'Left',
  center: 'Center',
  right: 'Right',
  top: 'Top',
  bottom: 'Bottom',
};

const ACTION_NAMES: Readonly<Record<RegionAction, string>> = {
  next: 'Next page',
  prev: 'Previous page',
  hud: 'Show controls',
  none: 'Nothing',
};

/** What a tap on each part of the page does. Changing one part makes it the reader's own layout. */
export function TapZoneEditor() {
  const settings = useSettingsStore((state) => state.tapZones);
  const change = useSettingsStore((state) => state.change);
  const actions = chosenActions(settings);
  const needsCenter = settings.preset === 'custom' && !opensControls(settings.custom);

  return (
    <div>
      <ChoiceGroup
        label="Tap Zones"
        options={PRESETS}
        value={settings.preset}
        onChange={(preset) => void change('tapZones', { ...settings, preset })}
        hint={
          settings.preset === 'classic'
            ? 'In comics with vertical pages, the top and bottom turn pages instead.'
            : undefined
        }
      />
      <div className="mt-4 flex items-center gap-4 min-[400px]:gap-5">
        <ZonePicture actions={actions} />
        <div className="grid min-w-0 grow gap-1.5">
          {TAP_REGIONS.map((region) => (
            <div key={region} className="grid grid-cols-[3.75rem_minmax(0,1fr)] items-center">
              <span aria-hidden className="text-sm">
                {REGION_NAMES[region]}
              </span>
              <Select
                label={`${REGION_NAMES[region]} zone`}
                options={ACTION_NAMES}
                value={actions[region]}
                onChange={(action) =>
                  void change('tapZones', {
                    preset: 'custom',
                    custom: { ...actions, [region]: action },
                  })
                }
              />
            </div>
          ))}
        </div>
      </div>
      {needsCenter && (
        <p role="status" className="mt-3 text-sm text-accent">
          One zone has to show the controls, so the center does.
        </p>
      )}
      <p className="mt-3 text-xs text-muted">
        Left and right swap by themselves in books that are read from right to left, such as manga
        and vertical Japanese.
      </p>
    </div>
  );
}

const SHORT_NAMES: Readonly<Record<RegionAction, string>> = {
  next: 'Next',
  prev: 'Back',
  hud: 'Menu',
  none: '–',
};

const COLORS: Readonly<Record<RegionAction, string>> = {
  next: 'bg-ink text-bg',
  prev: 'bg-muted text-bg',
  hud: 'bg-surface text-ink',
  none: 'bg-bg text-muted',
};

/** Where the name of a region is in the picture. */
const LABEL_CELLS: Readonly<Record<TapRegion, number>> = {
  top: 1,
  left: 3,
  center: 4,
  right: 5,
  bottom: 7,
};

/** A page in small, for a book that is read from left to right. */
function ZonePicture({ actions }: { actions: RegionActions }) {
  const zones = tapZonesFor('paginated', 'ltr', actions);
  const cells = Array.from({ length: 9 }, (_, index) => {
    // The middle of each cell, on a page that is three units wide and high.
    const point = { x: (index % 3) + 0.5, y: Math.floor(index / 3) + 0.5 };
    return tapRegionAt(point, { width: 3, height: 3 }, zones);
  });
  return (
    <div
      aria-hidden
      data-tap-zones
      className="grid h-52 w-24 shrink-0 min-[400px]:w-32 grid-cols-[3fr_4fr_3fr] grid-rows-[3fr_4fr_3fr] overflow-hidden rounded-xl border-2 border-line text-[0.6875rem] font-medium"
    >
      {cells.map((region, index) => (
        <span
          key={index}
          data-region={region}
          className={`grid place-items-center ${COLORS[actions[region]]}`}
        >
          {LABEL_CELLS[region] === index && SHORT_NAMES[actions[region]]}
        </span>
      ))}
    </div>
  );
}
