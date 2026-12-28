import { Copy } from 'lucide-react';
import { useEffect } from 'react';
import { SMALL_BUTTON } from '@/components/common/styles';
import { languageName } from '@/core/library-filter';
import { PROVIDER_NAMES } from '@/core/translation';
import type { InAppTranslation } from '@/services/translation-service';
import { useAnnotationStore } from '@/store/annotation-store';
import { useSettingsStore } from '@/store/settings-store';
import { describeTranslationProblem, useTranslationStore } from '@/store/translation-store';
import { useUiStore } from '@/store/ui-store';
import { japaneseText, SettingsLink, WordSheet } from './WordSheet';

/** What a passage means, from the service that the reader has set up. */
export function TranslateSheet() {
  const { source, result, retry } = useTranslationStore();
  const closePanel = useUiStore((state) => state.closePanel);

  useEffect(() => {
    const { source: passage, result: last } = useTranslationStore.getState();
    // After a reload, nobody knows any more what it was about.
    if (passage === '') closePanel();
    // The reader may come back from the settings, where they have just changed something.
    else if (last && last.status !== 'translated') void retry();
  }, [closePanel, retry]);

  return (
    <WordSheet title="Translation" header={<h2 className="font-serif text-xl">Translation</h2>}>
      <div aria-live="polite" aria-busy={result === null}>
        {result === null ? (
          <p className="text-muted">Translating…</p>
        ) : (
          <Result result={result} onRetry={() => void retry()} />
        )}
      </div>
      <section aria-label="Original" className="mt-6 border-t border-line pt-4">
        <h3 className="text-sm font-medium text-muted">Original</h3>
        <p
          {...japaneseText(source)}
          className="mt-1 font-serif break-words whitespace-pre-line text-muted"
        >
          {source}
        </p>
      </section>
    </WordSheet>
  );
}

function Result({ result, onRetry }: { result: InAppTranslation; onRetry: () => void }) {
  const targetLanguage = useSettingsStore((state) => state.translation.targetLanguage);
  const copy = useAnnotationStore((state) => state.copy);
  switch (result.status) {
    case 'unconfigured':
      return (
        <>
          <p>No translation service set up</p>
          <p className="mt-1 text-sm text-muted">
            Choose DeepL or LibreTranslate in the settings to translate passages here.
          </p>
          <SettingsLink section="translation" label="Translation settings" />
        </>
      );
    case 'failed':
      return (
        <>
          <p>{describeTranslationProblem(result)}</p>
          <div className="flex flex-wrap gap-x-2">
            <button type="button" onClick={onRetry} className={`mt-4 ${SMALL_BUTTON}`}>
              Try again
            </button>
            <button
              type="button"
              onClick={() =>
                useUiStore.getState().openPage({ page: 'settings', section: 'translation' })
              }
              className={`mt-4 ${SMALL_BUTTON}`}
            >
              Translation settings
            </button>
          </div>
        </>
      );
    case 'translated': {
      const { translatedText, detectedSourceLang, provider } = result;
      const languages = [detectedSourceLang, targetLanguage]
        .flatMap((code) => (code ? [languageName(code)] : []))
        .join(' → ');
      return (
        <>
          <p
            {...japaneseText(translatedText)}
            className="font-serif text-lg break-words whitespace-pre-line"
          >
            {translatedText}
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">
              {languages} · {PROVIDER_NAMES[provider]}
            </p>
            <button
              type="button"
              onClick={() => void copy(translatedText)}
              className={SMALL_BUTTON}
            >
              <Copy aria-hidden size={18} strokeWidth={1.75} />
              Copy translation
            </button>
          </div>
        </>
      );
    }
  }
}
