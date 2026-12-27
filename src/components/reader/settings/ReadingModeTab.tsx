import { ChoiceGroup } from '@/components/common/ChoiceGroup';
import type { ReadingLayout, TextLayout } from '@/core/reading-mode';
import type { FuriganaMode, ReadingFlow } from '@/core/types';
import type { LibraryBook } from '@/services/library-service';
import { useReaderStore } from '@/store/reader-store';
import { useSettingsStore } from '@/store/settings-store';

const FLOWS: { value: ReadingFlow; label: string }[] = [
  { value: 'paginated', label: 'Paginated' },
  { value: 'scrolled', label: 'Continuous Scroll' },
];

const LAYOUT_NAMES: Readonly<Record<TextLayout, string>> = {
  ltr: 'Horizontal (LTR)',
  'vertical-rl': 'Vertical',
  rtl: 'RTL',
};

const SHORT_LAYOUT_NAMES: Readonly<Record<TextLayout, string>> = {
  ...LAYOUT_NAMES,
  ltr: 'Horizontal',
};

const FURIGANA: { value: FuriganaMode; label: string }[] = [
  { value: 'show', label: 'Show' },
  { value: 'dim', label: 'Dim' },
  { value: 'hide', label: 'Hide' },
];

export function ReadingModeTab({ book, layout }: { book: LibraryBook; layout: ReadingLayout }) {
  const { setReadingFlow, setWritingMode } = useReaderStore.getState();
  const furigana = useSettingsStore((state) => state.furigana);
  const change = useSettingsStore((state) => state.change);

  return (
    <div className="space-y-5">
      <ChoiceGroup
        label="Reading Flow"
        options={FLOWS}
        value={layout.flow}
        onChange={(flow) => void setReadingFlow(flow)}
        hint={describeFlow(layout)}
        disabled={layout.fixedPages}
      />
      <ChoiceGroup
        label="Writing Mode for this book"
        options={[
          { value: 'auto', label: `Auto · ${SHORT_LAYOUT_NAMES[layout.detected]}` },
          { value: 'ltr', label: LAYOUT_NAMES.ltr },
          { value: 'vertical-rl', label: LAYOUT_NAMES['vertical-rl'] },
          { value: 'rtl', label: LAYOUT_NAMES.rtl },
        ]}
        value={book.writingMode}
        onChange={(writingMode) => void setWritingMode(writingMode)}
      />
      <ChoiceGroup
        label="Native Furigana"
        options={FURIGANA}
        value={furigana}
        onChange={(mode) => void change('furigana', mode)}
      />
    </div>
  );
}

function describeFlow({ fixedPages, chosen, flow }: ReadingLayout): string | undefined {
  if (fixedPages) return 'The pages of this book have a fixed design.';
  if (chosen !== 'vertical-rl') return undefined;
  return flow === 'scrolled'
    ? 'Vertical text is shown in horizontal lines while scrolling.'
    : 'Remembered separately for books with vertical text.';
}
