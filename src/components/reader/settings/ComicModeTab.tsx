import { ChoiceGroup } from '@/components/common/ChoiceGroup';
import { detectComicMode, type ComicReadingMode } from '@/core/comic-settings';
import type { LibraryBook } from '@/services/library-service';
import { useComicStore } from '@/store/comic-store';
import { useSettingsStore } from '@/store/settings-store';

const MODES: { value: ComicReadingMode; label: string }[] = [
  { value: 'manga-rtl', label: 'Manga (RTL)' },
  { value: 'comic-ltr', label: 'Comic (LTR)' },
  { value: 'vertical-paginated', label: 'Vertical Pages' },
  { value: 'webtoon', label: 'Webtoon' },
];

const nameOf = (mode: ComicReadingMode) => MODES.find(({ value }) => value === mode)?.label ?? mode;

export function ComicModeTab({ book }: { book: LibraryBook }) {
  const info = useComicStore((state) => state.info);
  const chosen = useSettingsStore((state) => state.comicReadingModes[book.id]);
  const preferred = useSettingsStore((state) => state['preset:comic'].readingMode);
  const { setComicMode, changeComicPreset } = useSettingsStore.getState();
  const detected = detectComicMode(info, preferred);

  return (
    <div className="space-y-5">
      <ChoiceGroup
        label="Reading Mode for this comic"
        options={[{ value: 'auto', label: `Auto · ${nameOf(detected)}` }, ...MODES]}
        value={chosen ?? 'auto'}
        onChange={(mode) => void setComicMode(book.id, mode === 'auto' ? null : mode)}
      />
      <ChoiceGroup
        label="Default for all other comics"
        options={MODES}
        value={preferred}
        onChange={(readingMode) => void changeComicPreset({ readingMode })}
        hint="Comics that say how they are read open that way instead."
      />
    </div>
  );
}
