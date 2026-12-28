import { useEffect, useId, type ReactNode } from 'react';
import { ChoiceGroup } from '@/components/common/ChoiceGroup';
import { FIELD, SMALL_BUTTON } from '@/components/common/styles';
import {
  activeProvider,
  PROVIDER_NAMES,
  TARGET_LANGUAGES,
  type TranslationProvider,
  type TranslationSettings as Settings,
  type TranslationTier,
} from '@/core/translation';
import { isAndroid } from '@/services/system-service';
import { useSettingsStore } from '@/store/settings-store';
import {
  describeTranslationProblem,
  isReadableByOthers,
  useTranslationStore,
} from '@/store/translation-store';

const PROVIDERS: readonly { value: TranslationProvider; label: string }[] = [
  { value: 'none', label: 'Off' },
  { value: 'deepl-free', label: 'DeepL API Free' },
  { value: 'libretranslate', label: 'LibreTranslate' },
];

const TIERS: readonly { value: TranslationTier; label: string }[] = [
  { value: 'native-first', label: 'Apps on this device' },
  { value: 'in-app', label: 'Inside Kanso' },
];

const TIER_HINTS: Readonly<Record<TranslationTier, string>> = {
  'native-first':
    'Opens an app such as Google Translate. If there is none, Kanso translates itself.',
  'in-app': 'Always uses the service below.',
};

/** How passages from books are translated. */
export function TranslationSettings() {
  const settings = useSettingsStore((state) => state.translation);
  const adjust = useSettingsStore((state) => state.adjust);
  const isUnsaved = useSettingsStore((state) => state.unsaved === 'translation');
  const forgetTest = useTranslationStore((state) => state.forgetTest);
  useEffect(() => forgetTest, [forgetTest]);

  const change = (changes: Partial<Settings>) => {
    forgetTest();
    adjust('translation', { ...settings, ...changes });
  };
  const { provider, preferredTier } = settings;

  return (
    <section aria-labelledby="translation" className="mt-10 max-w-xl">
      <h2 id="translation" tabIndex={-1} className="scroll-mt-24 font-medium outline-none">
        Translation
      </h2>
      <p className="mt-1 text-sm text-muted">
        Only the text you choose to translate is sent to the service, and only when you ask for it.
      </p>
      <div className="mt-4 flex flex-col gap-5">
        {isAndroid() && (
          <ChoiceGroup
            label="Translate with"
            options={TIERS}
            value={preferredTier}
            hint={TIER_HINTS[preferredTier]}
            onChange={(tier) => change({ preferredTier: tier })}
          />
        )}
        <ChoiceGroup
          label="Service"
          options={PROVIDERS}
          value={provider}
          onChange={(chosen) => change({ provider: chosen })}
        />
        {provider !== 'none' && (
          <>
            <Field label="Translate into">
              {(id) => (
                <select
                  id={id}
                  value={settings.targetLanguage}
                  onChange={(event) => change({ targetLanguage: event.target.value })}
                  className={`${FIELD} h-11`}
                >
                  {TARGET_LANGUAGES.map(({ code, name }) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {provider === 'deepl-free' ? (
              <SecretField
                label="API key"
                hint="From your DeepL account. Kanso keeps it on this device and only sends it to DeepL."
                value={settings.deeplApiKey}
                onChange={(deeplApiKey) => change({ deeplApiKey })}
              />
            ) : (
              <>
                <Field
                  label="Server address"
                  hint={
                    isReadableByOthers(settings.libreTranslateUrl)
                      ? 'This address isn’t encrypted. Others in the same network could read what you translate.'
                      : undefined
                  }
                >
                  {(id) => (
                    <input
                      id={id}
                      type="text"
                      inputMode="url"
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="https://translate.example.org"
                      value={settings.libreTranslateUrl}
                      onChange={(event) => change({ libreTranslateUrl: event.target.value })}
                      className={`${FIELD} h-11`}
                    />
                  )}
                </Field>
                <SecretField
                  label="API key (optional)"
                  hint="Only if the server asks for one."
                  value={settings.libreTranslateApiKey}
                  onChange={(libreTranslateApiKey) => change({ libreTranslateApiKey })}
                />
              </>
            )}
            <ConnectionTest isReady={activeProvider(settings) !== null} />
          </>
        )}
        {isUnsaved && (
          <p role="alert" className="text-sm text-accent">
            Couldn’t save the change. Try again.
          </p>
        )}
      </div>
    </section>
  );
}

function Field(props: {
  label: string;
  hint?: string | undefined;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-medium">
        {props.label}
      </label>
      {props.children(id)}
      {props.hint && <p className="mt-2 text-xs text-muted">{props.hint}</p>}
    </div>
  );
}

function SecretField(props: {
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={props.label} hint={props.hint}>
      {(id) => (
        <input
          id={id}
          type="password"
          // Browsers would otherwise offer to save it as the password of a website.
          autoComplete="off"
          spellCheck={false}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          className={`${FIELD} h-11`}
        />
      )}
    </Field>
  );
}

function ConnectionTest({ isReady }: { isReady: boolean }) {
  const { test, testConnection } = useTranslationStore();
  const isTesting = test?.status === 'testing';
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={!isReady || isTesting}
        onClick={() => void testConnection()}
        className={SMALL_BUTTON}
      >
        Test connection
      </button>
      <p role="status" className="min-w-0 text-sm break-words text-muted">
        {isTesting && 'Testing…'}
        {test?.status === 'translated' &&
          `${PROVIDER_NAMES[test.provider]} works: “${test.translatedText}”`}
        {test?.status === 'failed' && describeTranslationProblem(test)}
      </p>
    </div>
  );
}
