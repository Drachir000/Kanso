import { getAdapters } from '@/adapters';
import { HttpError } from '@/adapters/http/types';
import {
  activeProvider,
  buildTranslationRequest,
  readTranslation,
  TranslationError,
  type ActiveProvider,
  type Translation,
  type TranslationProblem,
  type TranslationSettings,
} from '@/core/translation';

export type InAppTranslation =
  | ({ status: 'translated'; provider: ActiveProvider } & Translation)
  /** No service is set up, or something is missing for it. */
  | { status: 'unconfigured' }
  | { status: 'failed'; provider: ActiveProvider; problem: TranslationProblem };

export type PassageTranslation =
  /** Another app has taken over, and shows the translation itself. */
  { status: 'native' } | InAppTranslation;

/**
 * Translates a passage. Android has apps for that which are better at it and often work offline, so
 * they come first unless the reader does not want that. If there is none, the service from the
 * settings does it. `onInApp` tells that this has begun.
 *
 * Never rejects. No result contains a key or anything else about the request.
 */
export async function translatePassage(
  text: string,
  { settings, onInApp }: { settings: TranslationSettings; onInApp?: () => void },
): Promise<PassageTranslation> {
  const { nativeHooks } = getAdapters();
  if (settings.preferredTier === 'native-first' && nativeHooks.isNativeAndroid()) {
    const isTaken = await nativeHooks.invokeNativeTranslate(text).catch((error: unknown) => {
      console.error('Could not open another app to translate', error);
      return false;
    });
    if (isTaken) return { status: 'native' };
  }
  onInApp?.();
  return translateInApp(text, settings);
}

/** Only asks the service from the settings. */
export async function translateInApp(
  text: string,
  settings: TranslationSettings,
): Promise<InAppTranslation> {
  const provider = activeProvider(settings);
  if (!provider) return { status: 'unconfigured' };
  try {
    const answer = await getAdapters().http.post(buildTranslationRequest(provider, text, settings));
    return { status: 'translated', provider, ...readTranslation(provider, answer) };
  } catch (error) {
    return { status: 'failed', provider, problem: problemOf(error) };
  }
}

/** Translates a single word, to see if everything is set up correctly. */
export const testConnection = (settings: TranslationSettings): Promise<InAppTranslation> =>
  translateInApp(settings.targetLanguage === 'en' ? 'こんにちは' : 'Hello', settings);

function problemOf(error: unknown): TranslationProblem {
  if (error instanceof TranslationError) return error.problem;
  if (error instanceof HttpError) {
    // The other reasons are only for files. Here, the status is a part of the answer.
    switch (error.reason) {
      case 'unreachable':
      case 'blocked':
      case 'timeout':
      case 'no-local-access':
        return error.reason;
    }
  }
  // Everything else is a mistake in this app. Its message could contain the request.
  console.error('Could not translate, for an unexpected reason');
  return 'unexpected-answer';
}
