import { create } from 'zustand';
import { PROVIDER_NAMES, toServerUrl, type TranslationProblem } from '@/core/translation';
import { isUnencrypted } from '@/core/server-url';
import {
  testConnection,
  translateInApp,
  translatePassage,
  type InAppTranslation,
} from '@/services/translation-service';
import { useSettingsStore } from './settings-store';
import { useUiStore } from './ui-store';

/** What came out of a test. Only true for the settings that it was started with. */
type ConnectionTest = { status: 'testing' } | InAppTranslation;

interface TranslationState {
  /** The passage that the sheet is about. Empty if there is none. */
  source: string;
  /** Null while it is being translated. */
  result: InAppTranslation | null;
  test: ConnectionTest | null;
  /** Hands the text to another app, or translates it in a sheet. */
  translate: (text: string) => Promise<void>;
  /** Tries again, for example after something was changed in the settings. */
  retry: () => Promise<void>;
  testConnection: () => Promise<void>;
  /** After a change, the last test does not say anything any more. */
  forgetTest: () => void;
}

const readSettings = () => useSettingsStore.getState().translation;

/** Translations of passages from the open book. */
export const useTranslationStore = create<TranslationState>()((set, get) => {
  /** Answers to older questions are ignored. */
  let latest = 0;
  let latestTest = 0;

  return {
    source: '',
    result: null,
    test: null,

    translate: async (text) => {
      const question = (latest += 1);
      const result = await translatePassage(text, {
        settings: readSettings(),
        onInApp: () => {
          if (question !== latest) return;
          set({ source: text, result: null });
          useUiStore.getState().replacePanel({ kind: 'translation' });
        },
      });
      if (question !== latest) return;
      if (result.status !== 'native') {
        set({ result });
        return;
      }
      const { panel, closePanel } = useUiStore.getState();
      if (panel?.kind === 'selection') closePanel();
    },

    retry: async () => {
      const { source } = get();
      if (source === '') return;
      const question = (latest += 1);
      set({ result: null });
      const result = await translateInApp(source, readSettings());
      if (question === latest) set({ result });
    },

    testConnection: async () => {
      const question = (latestTest += 1);
      set({ test: { status: 'testing' } });
      const test = await testConnection(readSettings());
      if (question === latestTest) set({ test });
    },

    forgetTest: () => {
      latestTest += 1;
      if (get().test) set({ test: null });
    },
  };
});

/** What went wrong, and what the reader can do about it. Never contains anything they have typed. */
export function describeTranslationProblem({
  provider,
  problem,
}: Extract<InAppTranslation, { status: 'failed' }>): string {
  const name = PROVIDER_NAMES[provider];
  const texts: Readonly<Record<TranslationProblem, string>> = {
    'key-refused': `${name} didn’t accept the API key. Check it in the settings.`,
    'quota-used-up': `Your ${name} quota for this month is used up.`,
    'too-many-requests': `${name} is getting too many requests. Try again in a moment.`,
    'too-long': `This passage is too long for ${name}. Select less text.`,
    language: `${name} can’t translate this into the chosen language.`,
    'unexpected-answer': `The answer didn’t come from ${name}. Check the address in the settings.`,
    'service-down': `${name} has a problem at the moment. Try again later.`,
    unreachable: `Couldn’t reach ${name}. Check your connection and the settings.`,
    blocked: `Browsers can’t use ${name} directly. It works when Kanso is started on this computer, or with LibreTranslate.`,
    timeout: `${name} took too long to answer. Try again.`,
    'no-local-access':
      'Kanso isn’t allowed to use your local network. You can allow that in the system settings of the app.',
  };
  return texts[problem];
}

/** Whether passages would be sent through the network in a way that others could read. */
export function isReadableByOthers(typedUrl: string): boolean {
  const url = toServerUrl(typedUrl);
  return url !== null && isUnencrypted(url);
}
