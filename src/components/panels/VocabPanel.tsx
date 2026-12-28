import { Download, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { SearchField } from '@/components/common/SearchField';
import { SMALL_BUTTON } from '@/components/common/styles';
import type { SavedVocab } from '@/core/types';
import { filterVocab } from '@/core/vocab';
import type { VocabFormat } from '@/services/vocab-service';
import { useVocabStore } from '@/store/vocab-store';
import { Drawer } from './Drawer';
import { japaneseText } from './WordSheet';

const EXPORTS: readonly { format: VocabFormat; label: string }[] = [
  { format: 'tsv', label: 'Export Anki (.tsv)' },
  { format: 'csv', label: 'Export (.csv)' },
];

/** All words that the reader has saved, from all books. */
export function VocabPanel() {
  const { items, load, exportAll } = useVocabStore();
  const [query, setQuery] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  useEffect(() => void load(), [load]);

  const onExport = async (format: VocabFormat) => {
    setIsExporting(true);
    await exportAll(format);
    setIsExporting(false);
  };

  const shown = items && filterVocab(items, query);
  return (
    <Drawer title="Saved words">
      <div className="relative h-full overflow-y-auto overscroll-contain pb-safe-4">
        <h2
          tabIndex={-1}
          // The dialog starts here instead of in the field, which would open the keyboard of a phone.
          ref={(element) => element?.setAttribute('autofocus', '')}
          className="px-6 pt-4 pb-2 font-serif text-xl outline-none"
        >
          Saved words
        </h2>
        {items?.length === 0 && (
          <div className="px-6 py-2 text-muted">
            <p>No saved words yet.</p>
            <p className="mt-2 text-sm">
              Look up a word in a book and save it. It is kept together with its sentence.
            </p>
          </div>
        )}
        {items && items.length > 0 && (
          <div className="flex flex-col gap-3 px-6 pb-2">
            <SearchField
              label="Search saved words"
              placeholder="Search saved words"
              value={query}
              onChange={setQuery}
            />
            <div className="flex flex-wrap gap-2">
              {EXPORTS.map(({ format, label }) => (
                <button
                  key={format}
                  type="button"
                  disabled={isExporting}
                  onClick={() => void onExport(format)}
                  className={`grow justify-center ${SMALL_BUTTON}`}
                >
                  <Download aria-hidden size={18} strokeWidth={1.75} />
                  {label}
                </button>
              ))}
            </div>
            <p aria-live="polite" className="text-sm text-muted empty:hidden">
              {shown?.length === 0 && `No saved word contains “${query.trim()}”.`}
            </p>
          </div>
        )}
        <ul>
          {shown?.map((item) => (
            <li key={item.id} className="border-b border-line px-6 py-3 last:border-b-0">
              <Card item={item} />
            </li>
          ))}
        </ul>
      </div>
    </Drawer>
  );
}

function Card({ item }: { item: SavedVocab }) {
  const { word, reading, meaning, contextSentence, bookTitle } = item;
  const remove = useVocabStore((state) => state.remove);
  return (
    <article aria-label={word}>
      <div className="-mr-3 flex items-center">
        <h3 {...japaneseText(word)} className="min-w-0 grow font-serif text-xl break-words">
          {word}
          {reading && <span className="ml-2 text-base text-muted">{reading}</span>}
        </h3>
        <IconButton icon={Trash2} label="Delete word" onClick={() => void remove(item.id)} />
      </div>
      <p className="break-words">{meaning}</p>
      {contextSentence && (
        <p
          {...japaneseText(contextSentence)}
          className="mt-2 border-l-2 border-line pl-3 font-serif break-words text-muted"
        >
          {contextSentence}
        </p>
      )}
      {bookTitle && <p className="mt-2 text-xs break-words text-muted">{bookTitle}</p>}
    </article>
  );
}
