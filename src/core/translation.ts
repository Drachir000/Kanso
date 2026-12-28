import { z } from 'zod';
import { languageName } from './library-filter';

/*
 * Translating a passage with a service that the reader has set up. Only builds requests and reads
 * answers. The key is a part of a request, so a request must never end up in a message or a log.
 */

export const TRANSLATION_PROVIDERS = ['none', 'deepl-free', 'libretranslate'] as const;
export type TranslationProvider = (typeof TRANSLATION_PROVIDERS)[number];
export type ActiveProvider = Exclude<TranslationProvider, 'none'>;

export const TRANSLATION_TIERS = ['native-first', 'in-app'] as const;
/** Whether to ask the apps of the device first. */
export type TranslationTier = (typeof TRANSLATION_TIERS)[number];

export interface TranslationSettings {
  preferredTier: TranslationTier;
  provider: TranslationProvider;
  /** One of `TARGET_LANGUAGES`. */
  targetLanguage: string;
  deeplApiKey: string;
  libreTranslateUrl: string;
  /** Empty if the server needs none. */
  libreTranslateApiKey: string;
}

export const PROVIDER_NAMES: Readonly<Record<ActiveProvider, string>> = {
  'deepl-free': 'DeepL',
  libretranslate: 'LibreTranslate',
};

/** Where the services do not use the common code. */
const SPECIAL_CODES: Readonly<Record<string, Partial<Record<ActiveProvider, string>>>> = {
  en: { 'deepl-free': 'EN-US' },
  pt: { 'deepl-free': 'PT-PT' },
  // Older servers only know these.
  'pt-BR': { libretranslate: 'pb' },
  'zh-Hans': { libretranslate: 'zh' },
  'zh-Hant': { libretranslate: 'zt' },
};

const TARGET_CODES = [
  'cs',
  'da',
  'de',
  'el',
  'en',
  'es',
  'fi',
  'fr',
  'hu',
  'it',
  'ja',
  'ko',
  'nl',
  'pl',
  'pt',
  'pt-BR',
  'ro',
  'ru',
  'sv',
  'tr',
  'uk',
  'zh-Hans',
  'zh-Hant',
] as const;

/** In alphabetical order. */
export const TARGET_LANGUAGES: readonly { code: string; name: string }[] = TARGET_CODES.map(
  (code) => ({ code, name: languageName(code) }),
).sort((a, b) => a.name.localeCompare(b.name, 'en'));

export const DEFAULT_TRANSLATION_SETTINGS: Readonly<TranslationSettings> = {
  preferredTier: 'native-first',
  provider: 'none',
  targetLanguage: 'en',
  deeplApiKey: '',
  libreTranslateUrl: '',
  libreTranslateApiKey: '',
};

export const translationSettingsSchema = z.object({
  preferredTier: z.enum(TRANSLATION_TIERS).catch(DEFAULT_TRANSLATION_SETTINGS.preferredTier),
  provider: z.enum(TRANSLATION_PROVIDERS).catch('none'),
  targetLanguage: z.enum(TARGET_CODES).catch('en'),
  deeplApiKey: z.string().catch(''),
  libreTranslateUrl: z.string().catch(''),
  libreTranslateApiKey: z.string().catch(''),
});

export interface TranslationRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface Translation {
  translatedText: string;
  /** Such as `ja`. Null if the service does not say. */
  detectedSourceLang: string | null;
}

export type TranslationProblem =
  /** The key is wrong, missing or belongs to another plan. */
  | 'key-refused'
  | 'quota-used-up'
  | 'too-many-requests'
  | 'too-long'
  /** The service cannot translate from or into this language. */
  | 'language'
  /** Something answered, but not in the way that this service would. */
  | 'unexpected-answer'
  /** The service itself has a problem. */
  | 'service-down'
  | 'unreachable'
  /** Browsers may not talk to this service directly. */
  | 'blocked'
  | 'timeout'
  /** Android has not allowed access to the local network. */
  | 'no-local-access';

/** Says what is wrong, and nothing about the request. */
export class TranslationError extends Error {
  override readonly name = 'TranslationError';

  constructor(readonly problem: TranslationProblem) {
    super(`The translation failed: ${problem}`);
  }
}

/** Null if something is missing without which nothing can be translated. */
export function activeProvider(settings: TranslationSettings): ActiveProvider | null {
  const { provider, deeplApiKey, libreTranslateUrl } = settings;
  if (provider === 'deepl-free') return deeplApiKey.trim() === '' ? null : provider;
  if (provider === 'libretranslate') return toServerUrl(libreTranslateUrl) ? provider : null;
  return null;
}

/**
 * The address of a server as people type it, such as `192.168.178.20:5000/`, without a slash at the
 * end. Null if it is none.
 */
export function toServerUrl(typed: string): string | null {
  const text = typed.trim();
  if (text === '') return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/translate$/, '');
  } catch {
    return null;
  }
}

/** Whether anybody in the same network could read along. Not on this device itself. */
export function isUnencrypted(serverUrl: string): boolean {
  return /^http:\/\/(?!(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$))/i.test(serverUrl);
}

export function buildTranslationRequest(
  provider: ActiveProvider,
  text: string,
  settings: TranslationSettings,
): TranslationRequest {
  const { targetLanguage } = settings;
  const target = SPECIAL_CODES[targetLanguage]?.[provider] ?? targetLanguage;
  const headers = { 'Content-Type': 'application/json' };
  if (provider === 'deepl-free') {
    return {
      url: 'https://api-free.deepl.com/v2/translate',
      headers: { ...headers, Authorization: `DeepL-Auth-Key ${settings.deeplApiKey.trim()}` },
      body: JSON.stringify({ text: [text], target_lang: target.toUpperCase() }),
    };
  }
  const key = settings.libreTranslateApiKey.trim();
  return {
    url: `${toServerUrl(settings.libreTranslateUrl) ?? ''}/translate`,
    headers,
    body: JSON.stringify({ q: text, source: 'auto', target, ...(key && { api_key: key }) }),
  };
}

const deepLAnswer = z.object({
  translations: z
    .array(z.object({ text: z.string(), detected_source_language: z.string().optional() }))
    .min(1),
});

const libreTranslateAnswer = z.object({
  translatedText: z.string(),
  detectedLanguage: z.object({ language: z.string() }).optional().catch(undefined),
});

const libreTranslateProblem = z.object({ error: z.string() });

/** Reads what a service has answered. Throws a `TranslationError` if that is no translation. */
export function readTranslation(
  provider: ActiveProvider,
  { status, body }: { status: number; body: string },
): Translation {
  const json = parseJson(body);
  if (status < 200 || status > 299) throw new TranslationError(problemOf(provider, status, json));

  if (provider === 'deepl-free') {
    const [translation] = deepLAnswer.safeParse(json).data?.translations ?? [];
    if (!translation) throw new TranslationError('unexpected-answer');
    return {
      translatedText: translation.text,
      detectedSourceLang: translation.detected_source_language?.toLowerCase() ?? null,
    };
  }
  const answer = libreTranslateAnswer.safeParse(json).data;
  if (!answer) throw new TranslationError('unexpected-answer');
  return {
    translatedText: answer.translatedText,
    detectedSourceLang: answer.detectedLanguage?.language ?? null,
  };
}

function problemOf(provider: ActiveProvider, status: number, json: unknown): TranslationProblem {
  switch (status) {
    case 401:
    case 403:
      return 'key-refused';
    case 413:
      return 'too-long';
    case 429:
      return 'too-many-requests';
    case 456:
      return 'quota-used-up';
  }
  if (status >= 500) return 'service-down';
  if (status !== 400) return 'unexpected-answer';
  if (provider === 'deepl-free') return 'language';
  // LibreTranslate uses 400 for everything that is wrong with a request.
  const message = libreTranslateProblem.safeParse(json).data?.error ?? '';
  if (/api key/i.test(message)) return 'key-refused';
  if (/exceeds text limit/i.test(message)) return 'too-long';
  if (/not supported|not available/i.test(message)) return 'language';
  return 'unexpected-answer';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
