// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { DatabaseAdapter } from '@/adapters/database/types';
import { HttpError, type HttpProblem } from '@/adapters/http/types';
import {
  activeProvider,
  buildTranslationRequest,
  DEFAULT_TRANSLATION_SETTINGS,
  TARGET_LANGUAGES,
  toServerUrl,
  translationSettingsSchema,
  type TranslationProblem,
  type TranslationSettings,
} from '@/core/translation';
import { isUnencrypted } from '@/core/server-url';
import { testConnection, translateInApp, translatePassage } from '@/services/translation-service';
import { describeTranslationProblem } from '@/store/translation-store';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

const KEY = 'secret-key-1234:fx';
const DEEPL: TranslationSettings = {
  ...DEFAULT_TRANSLATION_SETTINGS,
  provider: 'deepl-free',
  targetLanguage: 'de',
  deeplApiKey: ` ${KEY} `,
};
const LIBRE: TranslationSettings = {
  ...DEFAULT_TRANSLATION_SETTINGS,
  provider: 'libretranslate',
  libreTranslateUrl: 'http://192.168.1.20:5000/',
};

let adapters: TestAdapters;
let consoleCalls: MockInstance[];

beforeEach(() => {
  adapters = createTestAdapters({} as DatabaseAdapter);
  current.adapters = adapters;
  consoleCalls = (['error', 'warn', 'log', 'info', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined),
  );
});

const answer = (status: number, body: unknown) =>
  adapters.http.post.mockResolvedValue({
    status,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const onAndroid = (isTaken: boolean) => {
  adapters.nativeHooks.isNativeAndroid = () => true;
  vi.mocked(adapters.nativeHooks.invokeNativeTranslate).mockResolvedValue(isTaken);
};
const deepLWorks = () =>
  answer(200, { translations: [{ detected_source_language: 'JA', text: 'Das Meer war still.' }] });

describe('who translates', () => {
  it('is another app on Android, if there is one', async () => {
    onAndroid(true);
    const onInApp = vi.fn();
    expect(await translatePassage('海', { settings: DEEPL, onInApp })).toEqual({
      status: 'native',
    });
    expect(adapters.nativeHooks.invokeNativeTranslate).toHaveBeenCalledExactlyOnceWith('海');
    expect(onInApp).not.toHaveBeenCalled();
    expect(adapters.http.post).not.toHaveBeenCalled();
  });

  it.each(['has none', 'fails'])('is the chosen service if Android %s', async (reason) => {
    onAndroid(false);
    if (reason === 'fails') {
      vi.mocked(adapters.nativeHooks.invokeNativeTranslate).mockRejectedValue(new Error('x'));
    }
    deepLWorks();
    const onInApp = vi.fn(() => expect(adapters.http.post).not.toHaveBeenCalled());
    expect(await translatePassage('海', { settings: DEEPL, onInApp })).toMatchObject({
      status: 'translated',
      provider: 'deepl-free',
    });
    expect(onInApp).toHaveBeenCalledTimes(1);
  });

  it('is the service at once if the reader wants that, and always in a browser', async () => {
    deepLWorks();
    await translatePassage('海', { settings: DEEPL });
    onAndroid(true);
    await translatePassage('海', { settings: { ...DEEPL, preferredTier: 'in-app' } });
    expect(adapters.http.post).toHaveBeenCalledTimes(2);
    expect(adapters.nativeHooks.invokeNativeTranslate).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing was chosen', DEFAULT_TRANSLATION_SETTINGS],
    ['the key is missing', { ...DEEPL, deeplApiKey: ' ' }],
    ['the address is missing', { ...LIBRE, libreTranslateUrl: '' }],
    ['the address is none', { ...LIBRE, libreTranslateUrl: 'ftp://x' }],
  ])('is nobody if %s', async (_, settings) => {
    expect(await translatePassage('海', { settings })).toEqual({ status: 'unconfigured' });
    expect(activeProvider(settings)).toBeNull();
    expect(adapters.http.post).not.toHaveBeenCalled();
  });
});

describe('DeepL', () => {
  it('gets the passage and the key the way it wants them', async () => {
    deepLWorks();
    expect(await translateInApp('海は「静か」だった。\n', DEEPL)).toEqual({
      status: 'translated',
      provider: 'deepl-free',
      translatedText: 'Das Meer war still.',
      detectedSourceLang: 'ja',
    });
    const [request] = adapters.http.post.mock.calls[0] ?? [];
    expect(request).toMatchObject({
      url: 'https://api-free.deepl.com/v2/translate',
      headers: { 'Content-Type': 'application/json', Authorization: `DeepL-Auth-Key ${KEY}` },
    });
    expect(JSON.parse(request?.body ?? '')).toEqual({
      text: ['海は「静か」だった。\n'],
      target_lang: 'DE',
    });
  });

  it.each<[number, TranslationProblem]>([
    [403, 'key-refused'],
    [456, 'quota-used-up'],
    [429, 'too-many-requests'],
    [413, 'too-long'],
    [400, 'language'],
    [503, 'service-down'],
    [404, 'unexpected-answer'],
  ])('explains the status %i', async (status, problem) => {
    answer(status, { message: 'Whatever' });
    expect(await translateInApp('海', DEEPL)).toEqual({
      status: 'failed',
      provider: 'deepl-free',
      problem,
    });
  });
});

describe('LibreTranslate', () => {
  it('gets the passage at the address of the reader', async () => {
    answer(200, {
      translatedText: 'The sea was quiet.',
      detectedLanguage: { confidence: 90, language: 'ja' },
    });
    expect(await translateInApp('海は静かだった。', LIBRE)).toEqual({
      status: 'translated',
      provider: 'libretranslate',
      translatedText: 'The sea was quiet.',
      detectedSourceLang: 'ja',
    });
    const [request] = adapters.http.post.mock.calls[0] ?? [];
    expect(request?.url).toBe('http://192.168.1.20:5000/translate');
    expect(JSON.parse(request?.body ?? '')).toEqual({
      q: '海は静かだった。',
      source: 'auto',
      target: 'en',
    });
    await translateInApp('海', { ...LIBRE, libreTranslateApiKey: KEY });
    expect(JSON.parse(adapters.http.post.mock.lastCall?.[0].body ?? '')).toMatchObject({
      api_key: KEY,
    });
  });

  it.each<[number, unknown, TranslationProblem]>([
    [403, { error: 'Invalid API key' }, 'key-refused'],
    [400, { error: 'Visit https://x to get an API key' }, 'key-refused'],
    [400, { error: 'Invalid request: request (9) exceeds text limit (5)' }, 'too-long'],
    [400, { error: 'xx is not supported' }, 'language'],
    [429, { error: 'Slowdown' }, 'too-many-requests'],
    [500, 'oops', 'service-down'],
    [200, '<html>A router</html>', 'unexpected-answer'],
    [200, { translatedText: 5 }, 'unexpected-answer'],
  ])('explains the answer %i %j', async (status, body, problem) => {
    answer(status, body);
    expect(await translateInApp('海', LIBRE)).toMatchObject({ status: 'failed', problem });
  });

  it.each([
    ['192.168.1.20:5000', 'http://192.168.1.20:5000'],
    [' https://example.org/translate ', 'https://example.org'],
    ['https://example.org/libre/', 'https://example.org/libre'],
    ['http://user:pass@example.org', null],
    ['not an address', null],
    ['', null],
  ])('understands the address %j', (typed, url) => {
    expect(toServerUrl(typed)).toBe(url);
  });

  it('is only readable by others without encryption, and outside of this device', () => {
    expect(isUnencrypted('http://192.168.1.20:5000')).toBe(true);
    expect(isUnencrypted('http://localhost.example.org')).toBe(true);
    for (const url of ['https://example.org', 'http://127.0.0.1:5000', 'http://localhost']) {
      expect(isUnencrypted(url)).toBe(false);
    }
  });
});

it('tests a connection with a word that is not in the target language already', async () => {
  deepLWorks();
  await testConnection(DEEPL);
  await testConnection({ ...DEEPL, targetLanguage: 'en' });
  const texts = adapters.http.post.mock.calls.map(
    ([{ body = '' }]) => (JSON.parse(body) as { text: string[] }).text[0],
  );
  expect(texts).toEqual(['Hello', 'こんにちは']);
});

it('has a name and a code of each service for every language', () => {
  expect(TARGET_LANGUAGES.length).toBeGreaterThan(20);
  for (const { code, name } of TARGET_LANGUAGES) {
    expect(name).not.toBe(code);
    const { body } = buildTranslationRequest('deepl-free', 'x', { ...DEEPL, targetLanguage: code });
    expect(body).toMatch(/"target_lang":"[A-Z]{2}(-[A-Z]{2,4})?"/);
  }
});

it('repairs settings that make no sense', () => {
  expect(translationSettingsSchema.parse({ provider: 'x', targetLanguage: 5 })).toEqual(
    DEFAULT_TRANSLATION_SETTINGS,
  );
  expect(translationSettingsSchema.parse(DEEPL)).toEqual(DEEPL);
});

describe('keys', () => {
  const problems: HttpProblem[] = [
    'unreachable',
    'blocked',
    'timeout',
    'no-local-access',
    'not-found',
  ];
  const failures: [string, () => void][] = [
    ...problems.map((problem): [string, () => void] => [
      problem,
      () => adapters.http.post.mockRejectedValue(new HttpError(problem)),
    ]),
    // Some services repeat the request in their answer.
    ['a refusal', () => answer(403, { message: `Wrong key ${KEY}`, error: KEY })],
    ['a mistake', () => answer(400, { error: `API key ${KEY} is wrong` })],
    ['a strange answer', () => answer(200, `Your key is ${KEY}`)],
    [
      'an unknown error',
      () => adapters.http.post.mockRejectedValue(new Error(`Authorization: ${KEY}`)),
    ],
  ];

  it.each(failures)('are never shown or logged after %s', async (_, fail) => {
    fail();
    for (const settings of [DEEPL, { ...LIBRE, libreTranslateApiKey: KEY }]) {
      const result = await translateInApp('海', settings);
      if (result.status !== 'failed') throw new Error('It should have failed');
      expect(JSON.stringify(result)).not.toContain('secret');
      const message = describeTranslationProblem(result);
      expect(message.length).toBeGreaterThan(20);
      expect(message).not.toContain('secret');
    }
    const logged = consoleCalls.flatMap((level) => level.mock.calls.flat() as unknown[]);
    expect(logged.map(String).join()).not.toContain('secret');
  });
});
