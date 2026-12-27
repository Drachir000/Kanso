import { ChoiceGroup } from '@/components/common/ChoiceGroup';
import { Switch } from '@/components/common/Switch';
import type {
  ComicBackground,
  ComicFitMode,
  ComicSpreadMode,
  WideSpreadBehavior,
} from '@/core/comic-settings';
import { useComicMode } from '@/store/comic-store';
import { useSettingsStore } from '@/store/settings-store';

const FITS: { value: ComicFitMode; label: string }[] = [
  { value: 'fit-screen', label: 'Whole Page' },
  { value: 'fit-width', label: 'Width' },
  { value: 'fit-height', label: 'Height' },
];

const SPREADS: { value: ComicSpreadMode; label: string }[] = [
  { value: 'auto-2up', label: 'Two on Wide Screens' },
  { value: 'single', label: 'Always One' },
];

const WIDE_PAGES: { value: WideSpreadBehavior; label: string }[] = [
  { value: 'fit-height-pan', label: 'Full Height, Swipe Across' },
  { value: 'fit-screen', label: 'Whole Page' },
];

const BACKGROUNDS: { value: ComicBackground; label: string }[] = [
  { value: 'oled-black', label: 'Black' },
  { value: 'theme', label: 'Theme' },
];

export function ComicLayoutTab() {
  const mode = useComicMode();
  const preset = useSettingsStore((state) => state['preset:comic']);
  const { changeComicPreset, resetComicLayout } = useSettingsStore.getState();
  const isStrip = mode === 'webtoon';
  const hasSpreads = mode === 'manga-rtl' || mode === 'comic-ltr';

  return (
    <div className="space-y-5">
      <p className="text-xs text-muted">
        Saved for <strong className="text-ink">All Comics</strong>
      </p>
      <ChoiceGroup
        label="Fit"
        options={FITS}
        value={preset.fitMode}
        onChange={(fitMode) => void changeComicPreset({ fitMode })}
        disabled={isStrip}
        hint={isStrip ? 'A webtoon always fills the width.' : undefined}
      />
      <ChoiceGroup
        label="Pages Side by Side"
        options={SPREADS}
        value={preset.spreadMode}
        onChange={(spreadMode) => void changeComicPreset({ spreadMode })}
        disabled={!hasSpreads}
        hint={hasSpreads ? undefined : 'Only for pages that turn sideways.'}
      />
      {hasSpreads && preset.spreadMode === 'auto-2up' && (
        <Switch
          label="Show the cover alone"
          checked={preset.coverSolo}
          onChange={(coverSolo) => void changeComicPreset({ coverSolo })}
        />
      )}
      <ChoiceGroup
        label="Wide Pages on a Tall Screen"
        options={WIDE_PAGES}
        value={preset.wideSpreadBehavior}
        onChange={(wideSpreadBehavior) => void changeComicPreset({ wideSpreadBehavior })}
        disabled={isStrip}
      />
      <ChoiceGroup
        label="Background"
        options={BACKGROUNDS}
        value={preset.background}
        onChange={(background) => void changeComicPreset({ background })}
      />
      <button
        type="button"
        onClick={() => void resetComicLayout()}
        className="min-h-11 w-full cursor-pointer rounded-lg border border-line text-sm"
      >
        Reset Page Layout
      </button>
    </div>
  );
}
