import { Bookmark, BookMarked, ChevronRight } from 'lucide-react';
import { useEffect } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { PackInstall } from '@/components/common/PackInstall';
import { SearchField } from '@/components/common/SearchField';
import { SMALL_BUTTON } from '@/components/common/styles';
import type { KanjiEntry } from '@/core/dictionary';
import { describeWordCount } from '@/core/dictionary-catalog';
import { languageName } from '@/core/library-filter';
import type { DictionaryGap, LookupEntry, WordLookup } from '@/services/dictionary-service';
import { toVocab, useDictionaryStore } from '@/store/dictionary-store';
import { usePackStore } from '@/store/pack-store';
import { useUiStore } from '@/store/ui-store';
import { findSaved, useVocabStore } from '@/store/vocab-store';
import { japaneseText, SettingsLink, WordSheet } from './WordSheet';

/** What a word means, from the installed dictionaries. */
export function DictSheet() {
  const { term, setTerm, enter, answer, isSearching, hasFailed } = useDictionaryStore();
  const loadVocab = useVocabStore((state) => state.load);
  const replacePanel = useUiStore((state) => state.replacePanel);
  // Looks the word up again as soon as a dictionary has been installed.
  const packs = usePackStore((state) => state.packs);
  useEffect(() => enter(), [enter, packs]);
  useEffect(() => void loadVocab(), [loadVocab]);

  const { result, gap = null } = answer ?? {};
  const hasEntries = result?.state === 'ready' && result.entries.length > 0;
  const areAllOff = result?.state === 'packs-off';
  return (
    <WordSheet
      title="Dictionary"
      header={
        <div className="flex items-center gap-1">
          <div className="min-w-0 grow">
            <SearchField
              label="Look up a word"
              placeholder="Look up a word"
              value={term}
              onChange={setTerm}
            />
          </div>
          <IconButton
            icon={BookMarked}
            label="Saved words"
            onClick={() => replacePanel({ kind: 'vocabulary' })}
          />
        </div>
      }
    >
      <div aria-busy={isSearching}>
        {hasFailed && (
          <p role="alert" className="text-muted">
            The dictionaries couldn’t be read. Try again.
          </p>
        )}
        {!result && !hasFailed && (
          <p className="text-muted">
            {isSearching ? 'Looking it up…' : 'Type a word to look it up.'}
          </p>
        )}
        {result?.state === 'ready' && <Answer lookup={result} />}
        {result?.state === 'no-packs' && !gap && (
          <SetupHint title="No dictionary installed">
            Add one in the settings. Then you can look up words without a connection.
          </SetupHint>
        )}
        {areAllOff && (
          <SetupHint title="All dictionaries are turned off">
            Turn one on to look up words.
          </SetupHint>
        )}
        {gap && !(areAllOff && gap.state === 'turned-off') && (
          <Gap gap={gap} hasEntries={hasEntries} hasSetupHint={areAllOff} />
        )}
      </div>
    </WordSheet>
  );
}

function SetupHint({ title, children }: { title: string; children: string }) {
  return (
    <>
      <p>{title}</p>
      <p className="mt-1 text-sm text-muted">{children}</p>
      <SettingsLink section="dictionaries" label="Dictionary settings" />
    </>
  );
}

/** Helps out if there is no dictionary for the language of the word. */
function Gap(props: {
  gap: DictionaryGap;
  /** Another dictionary has an answer. */
  hasEntries: boolean;
  /** There is already a way to the settings. */
  hasSetupHint: boolean;
}) {
  const { gap, hasEntries, hasSetupHint } = props;
  const language = languageName(gap.language);
  if (gap.state === 'missing' && gap.pack) {
    const { name, wordCount, license } = gap.pack;
    return (
      <>
        <section
          aria-label={`${language} dictionary`}
          className="my-3 rounded-xl border border-line p-4 first:mt-0"
        >
          <p>No {language} dictionary installed</p>
          <p className="mt-1 text-sm text-muted">
            {name}, {describeWordCount(wordCount)}, {license}. Works without a connection once it’s
            installed.
          </p>
          <PackInstall pack={gap.pack} label={`Download ${language} Dictionary`} />
        </section>
        {!hasEntries && !hasSetupHint && (
          <SettingsLink section="dictionaries" label="Dictionary settings" />
        )}
      </>
    );
  }
  // An answer from another dictionary may be all that the reader wanted.
  if (hasEntries || hasSetupHint) return null;
  return (
    <div className="mt-3 first:mt-0">
      {gap.state === 'missing' ? (
        <SetupHint title={`No ${language} dictionary installed`}>
          You may find one in the settings, under “Browse more languages”.
        </SetupHint>
      ) : (
        <SetupHint title={`Your ${language} dictionary is turned off`}>
          Turn it on to look up words.
        </SetupHint>
      )}
    </div>
  );
}

function Answer({ lookup }: { lookup: WordLookup }) {
  const { query, deconjugatedFrom, entries, kanji } = lookup;
  return (
    <>
      {deconjugatedFrom !== undefined && (
        <p
          {...japaneseText(query)}
          className="mb-3 w-fit rounded-full bg-surface px-3 py-1 text-sm break-words text-muted"
        >
          {deconjugatedFrom} → <strong className="font-medium text-ink">{query}</strong>
        </p>
      )}
      <p role="status" className="text-muted empty:hidden">
        {entries.length === 0 && `No entry for “${query}”.`}
      </p>
      {entries.map((entry, index) => (
        <div key={index}>
          {entry.packName !== entries[index - 1]?.packName && (
            <p className="pt-1 text-xs text-muted">{entry.packName}</p>
          )}
          <Entry entry={entry} />
        </div>
      ))}
      {kanji.length > 0 && (
        <section aria-label="Kanji" className="pt-4">
          <h3 className="text-sm font-medium text-muted">Kanji</h3>
          {kanji.map((entry) => (
            <KanjiDetails key={entry.literal} entry={entry} isOpen={kanji.length === 1} />
          ))}
        </section>
      )}
    </>
  );
}

function Entry({ entry }: { entry: LookupEntry }) {
  const { headword, reading, otherSpellings, partOfSpeech, glosses } = entry;
  return (
    <article aria-label={headword} className="border-b border-line py-3 last:border-b-0">
      <div className="flex items-start gap-3">
        <h3 {...japaneseText(headword)} className="min-w-0 grow font-serif text-2xl break-words">
          {headword}
          {reading && <span className="ml-3 text-base text-muted">{reading}</span>}
        </h3>
        <SaveButton entry={entry} />
      </div>
      {partOfSpeech && <p className="text-sm text-muted">{partOfSpeech}</p>}
      <ol className="mt-1.5 list-outside list-decimal space-y-1 pl-6 marker:text-muted">
        {glosses.map((gloss, index) => (
          <li key={index} className="break-words">
            {gloss}
          </li>
        ))}
      </ol>
      {otherSpellings.length > 0 && (
        <p className="mt-1.5 text-sm text-muted">
          Also written{' '}
          <span {...japaneseText(otherSpellings.join(''))}>{otherSpellings.join(', ')}</span>
        </p>
      )}
    </article>
  );
}

/** Keeps the word together with the sentence that it comes from. A second tap takes it back. */
function SaveButton({ entry }: { entry: LookupEntry }) {
  const { items, save, remove } = useVocabStore();
  const { answer, context, book } = useDictionaryStore();
  const word = toVocab(entry, { answer, context, book });
  const saved = findSaved(items, word);
  return (
    <button
      type="button"
      disabled={items === null}
      onClick={() => void (saved ? remove(saved.id) : save(word))}
      className={`shrink-0 ${SMALL_BUTTON}`}
    >
      <Bookmark
        aria-hidden
        size={18}
        strokeWidth={1.75}
        className={saved ? 'fill-accent text-accent' : undefined}
      />
      {saved ? 'Saved' : 'Save word'}
    </button>
  );
}

const describeGrade = (grade: number) =>
  grade <= 6 ? `Grade ${grade}` : grade === 8 ? 'Secondary school' : 'Used in names';

function KanjiDetails({ entry, isOpen }: { entry: KanjiEntry; isOpen: boolean }) {
  const { literal, meanings, onyomi, kunyomi, strokeCount, grade, formerJlptLevel } = entry;
  const facts = [
    { label: 'On’yomi', value: onyomi.join('、'), isJapanese: true },
    { label: 'Kun’yomi', value: kunyomi.join('、'), isJapanese: true },
    { label: 'Strokes', value: strokeCount === null ? '' : String(strokeCount) },
    { label: 'School', value: grade === null ? '' : describeGrade(grade) },
    // The levels N5 to N1 are newer than the files that dictionaries are made from.
    {
      label: 'JLPT before 2010',
      value: formerJlptLevel === null ? '' : `Level ${formerJlptLevel}`,
    },
  ].filter(({ value }) => value !== '');
  return (
    <details open={isOpen} className="group border-b border-line last:border-b-0">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-4 [&::-webkit-details-marker]:hidden">
        <span {...japaneseText(literal)} className="text-3xl">
          {literal}
        </span>
        <span className="min-w-0 grow break-words">{meanings.join(', ')}</span>
        <ChevronRight
          aria-hidden
          size={18}
          className="shrink-0 text-muted transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
      </summary>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 pb-3 text-sm">
        {facts.map(({ label, value, isJapanese = false }) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd {...(isJapanese && { lang: 'ja' })} className="break-words">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
