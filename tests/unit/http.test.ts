import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidHttp } from '@/adapters/http/android-http';
import { HttpError } from '@/adapters/http/types';
import { WebHttp } from '@/adapters/http/web-http';
import capacitorConfig from '../../capacitor.config';

const { plugin, http } = vi.hoisted(() => ({
  plugin: {
    requestLocalNetworkAccess: vi.fn(),
    downloadFile: vi.fn(),
    cancelDownload: vi.fn(),
    addListener: vi.fn(),
  },
  http: { request: vi.fn() },
}));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => plugin, CapacitorHttp: http }));
vi.mock('@capacitor/filesystem', () => ({ Directory: { Data: 'DATA' } }));

const DEEPL = 'https://api-free.deepl.com/v2/translate';
const REQUEST = {
  url: DEEPL,
  headers: { 'Content-Type': 'application/json', Authorization: 'secret' },
  body: '{"text":["海"]}',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

const TOKEN = { Authorization: 'MediaBrowser Token="secret"' };
/** What a browser returns for a redirect that it must not follow. */
const redirected = () =>
  Object.defineProperty(new Response(null), 'type', { value: 'opaqueredirect' });

async function problemOf(call: Promise<unknown>): Promise<string> {
  const error = await call.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof HttpError)) throw new Error('Not an HttpError');
  expect(JSON.stringify([error, error.message, error.cause])).not.toMatch(/secret|deepl/);
  return error.reason;
}

describe('in a browser', () => {
  const answer = vi.fn<typeof fetch>();
  const writeAppFile = vi.fn((path: string) => Promise.resolve(path));
  const web = new WebHttp({ writeAppFile });
  beforeEach(() => {
    answer.mockReset();
    writeAppFile.mockReset();
    vi.stubGlobal('fetch', answer);
  });

  it('asks its own server to talk to DeepL', async () => {
    answer.mockResolvedValue(json({ message: 'no' }, 403));
    expect(await web.post(REQUEST)).toEqual({ status: 403, body: '{"message":"no"}' });
    const [url, options] = answer.mock.calls[0] ?? [];
    expect(url).toBe('/relay/deepl/v2/translate');
    expect(options).toMatchObject({
      method: 'POST',
      headers: REQUEST.headers,
      body: REQUEST.body,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  });

  it('talks to all other servers directly', async () => {
    answer.mockResolvedValue(json({ translatedText: 'sea' }));
    await web.post({ ...REQUEST, url: 'http://127.0.0.1:5000/translate' });
    expect(answer.mock.calls[0]?.[0]).toBe('http://127.0.0.1:5000/translate');
  });

  it('notices that its server cannot do that', async () => {
    // Other servers answer with the app itself, or with an error page.
    answer.mockResolvedValueOnce(new Response('<!doctype html>', { status: 200 }));
    expect(await problemOf(web.post(REQUEST))).toBe('blocked');
    answer.mockResolvedValueOnce(new Response('Not found', { status: 404 }));
    expect(await problemOf(web.post(REQUEST))).toBe('blocked');
    // This one has a relay, but no connection.
    answer.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await problemOf(web.post(REQUEST))).toBe('unreachable');
  });

  it('says nothing but the reason if there is no answer', async () => {
    answer.mockRejectedValueOnce(new TypeError(`Failed to fetch ${DEEPL} secret`));
    expect(await problemOf(web.post(REQUEST))).toBe('unreachable');
    answer.mockRejectedValueOnce(new DOMException('secret', 'TimeoutError'));
    expect(await problemOf(web.post(REQUEST))).toBe('timeout');
  });

  it('downloads into the app files', async () => {
    const bytes = Uint8Array.of(1, 2, 3);
    const onProgress = vi.fn();
    const headers = { 'content-length': '3' };
    answer.mockResolvedValueOnce(new Response(bytes, { headers }));
    await web.download({ url: 'https://example.org/a.db' }, 'incoming/a', onProgress);
    expect(writeAppFile).toHaveBeenCalledExactlyOnceWith('incoming/a', bytes);
    expect(onProgress).toHaveBeenLastCalledWith(3, 3);

    // The size is that of the packed file.
    const packed = { 'content-length': '2', 'content-encoding': 'gzip' };
    answer.mockResolvedValueOnce(new Response(bytes, { headers: packed }));
    await web.download({ url: 'https://example.org/a.db' }, 'incoming/a', onProgress);
    expect(onProgress).toHaveBeenLastCalledWith(3, null);

    answer.mockResolvedValueOnce(new Response('gone', { status: 404 }));
    writeAppFile.mockClear();
    const missing = web.download({ url: 'https://example.org/a.db' }, 'incoming/a', onProgress);
    expect(await problemOf(missing)).toBe('not-found');
    expect(writeAppFile).not.toHaveBeenCalled();
  });

  it('reads a list that everybody may read', async () => {
    answer.mockResolvedValueOnce(json(['list']));
    expect(await web.get({ url: 'https://freedict.org/freedict-database.json' })).toEqual({
      status: 200,
      body: '["list"]',
    });
    expect(answer.mock.calls[0]?.[0]).toBe('https://freedict.org/freedict-database.json');
    // Its text may say more than the status.
    answer.mockResolvedValueOnce(json('gone', 404));
    expect(await web.get({ url: 'https://example.org/' })).toEqual({ status: 404, body: '"gone"' });
    answer.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await problemOf(web.get({ url: 'https://example.org/' }))).toBe('unreachable');
  });

  it('sends a token only as a header, and only to the server it is for', async () => {
    const request = { url: 'http://nas.local:8096/x', headers: TOKEN, followRedirects: false };
    const calls = {
      GET: () => web.get(request),
      POST: () => web.post(request),
      PUT: () => web.put({ ...request, body: '{}' }),
      DELETE: () => web.delete(request),
    };
    for (const [method, call] of Object.entries(calls)) {
      answer.mockReset().mockResolvedValue(json({}, 401));
      // The answer may explain the problem.
      expect(await call()).toEqual({ status: 401, body: '{}' });
      const [url, options] = answer.mock.calls[0] ?? [];
      expect(url).toBe('http://nas.local:8096/x');
      expect(options).toMatchObject({ method, headers: TOKEN, redirect: 'manual' });
      expect(options).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });

      answer.mockReset().mockResolvedValue(redirected());
      expect(await problemOf(call())).toBe('moved');
    }

    answer.mockReset().mockImplementation(() => Promise.resolve(new Response(Uint8Array.of(1, 2))));
    expect(await web.getBytes(request)).toEqual(Uint8Array.of(1, 2));
    await web.download(request, 'incoming/a', () => undefined);
    for (const [, options] of answer.mock.calls) {
      expect(options).toMatchObject({ method: 'GET', headers: TOKEN, redirect: 'manual' });
    }
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [500, 'not-found'],
  ])('explains why there is no file after status %i', async (status, problem) => {
    const request = { url: 'http://nas.local:8096/x', headers: TOKEN, followRedirects: false };
    answer.mockImplementation(() => Promise.resolve(new Response('secret', { status })));
    expect(await problemOf(web.getBytes(request))).toBe(problem);
    expect(await problemOf(web.download(request, 'incoming/a', () => undefined))).toBe(problem);
    answer.mockResolvedValue(redirected());
    expect(await problemOf(web.getBytes(request))).toBe('moved');
    expect(await problemOf(web.download(request, 'incoming/a', () => undefined))).toBe('moved');
    expect(writeAppFile).not.toHaveBeenCalled();
  });

  const WORDNET = 'https://en-word.net/downloads/english-wordnet-2026-json.zip';
  const downloadWordnet = (signal?: AbortSignal) =>
    web.download({ url: WORDNET }, 'incoming/a', () => undefined, signal);

  it('asks its own server for the dictionaries that refuse web pages', async () => {
    const headers = { 'content-type': 'application/zip' };
    answer.mockResolvedValueOnce(new Response(Uint8Array.of(1), { headers }));
    await downloadWordnet();
    const [url, options] = answer.mock.calls[0] ?? [];
    expect(url).toBe('/relay/dictionary/en-word.net/downloads/english-wordnet-2026-json.zip');
    expect(options).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(writeAppFile).toHaveBeenCalledExactlyOnceWith('incoming/a', Uint8Array.of(1));
  });

  it('never takes a page for a dictionary', async () => {
    // Every server without the relay answers with the app itself.
    const headers = { 'content-type': 'text/html;charset=utf-8' };
    answer.mockResolvedValueOnce(new Response('<!doctype html>', { headers }));
    expect(await problemOf(downloadWordnet())).toBe('blocked');
    answer.mockResolvedValueOnce(new Response('', { status: 404, headers }));
    expect(await problemOf(downloadWordnet())).toBe('blocked');
    answer.mockResolvedValueOnce(new Response('', { status: 502 }));
    expect(await problemOf(downloadWordnet())).toBe('unreachable');
    answer.mockResolvedValueOnce(new Response('', { status: 404 }));
    expect(await problemOf(downloadWordnet())).toBe('not-found');
    expect(writeAppFile).not.toHaveBeenCalled();
  });

  it('stops a download as soon as nobody wants it', async () => {
    const controller = new AbortController();
    const { signal } = controller;
    // The first piece arrives, and then nothing.
    const body = new ReadableStream({
      start: (stream) => {
        stream.enqueue(Uint8Array.of(1));
        signal.addEventListener('abort', () => stream.error(signal.reason));
      },
    });
    answer.mockResolvedValueOnce(new Response(body));
    const download = downloadWordnet(signal);
    controller.abort();
    await expect(download).rejects.toBe(signal.reason);
    expect(answer.mock.calls[0]?.[1]?.signal).toBe(signal);
    expect(writeAppFile).not.toHaveBeenCalled();
  });
});

describe('on Android', () => {
  const android = new AndroidHttp();
  const javaError = (code: string) => Object.assign(new Error('secret deepl.com'), { code });
  beforeEach(() => {
    plugin.requestLocalNetworkAccess.mockReset().mockResolvedValue({ granted: true });
    http.request.mockReset();
    plugin.downloadFile.mockReset().mockResolvedValue(undefined);
    plugin.cancelDownload.mockReset().mockResolvedValue(undefined);
    plugin.addListener.mockReset().mockResolvedValue({ remove: () => Promise.resolve() });
  });

  it('lets the app make the request, and returns every answer as text', async () => {
    http.request.mockResolvedValueOnce({ status: 200, data: { translations: [] } });
    expect(await android.post(REQUEST)).toEqual({ status: 200, body: '{"translations":[]}' });
    expect(http.request).toHaveBeenCalledExactlyOnceWith({
      url: DEEPL,
      method: 'POST',
      headers: REQUEST.headers,
      data: REQUEST.body,
      connectTimeout: 10_000,
      readTimeout: 30_000,
    });
    http.request.mockResolvedValueOnce({ status: 502, data: '<html>' });
    expect(await android.post(REQUEST)).toEqual({ status: 502, body: '<html>' });
  });

  it.each([
    ['http://192.168.1.20:5000/translate', '192.168.1.20'],
    ['http://[fd00::1]:5000/translate', 'fd00::1'],
    ['http://nas.local/translate', 'nas.local'],
  ])('asks before it uses %s in the local network', async (url, host) => {
    plugin.requestLocalNetworkAccess.mockResolvedValue({ granted: false });
    expect(await problemOf(android.post({ ...REQUEST, url }))).toBe('no-local-access');
    expect(plugin.requestLocalNetworkAccess).toHaveBeenCalledExactlyOnceWith({ host });
    expect(http.request).not.toHaveBeenCalled();
  });

  it('works with versions of the app that cannot ask', async () => {
    plugin.requestLocalNetworkAccess.mockRejectedValue(javaError('UNIMPLEMENTED'));
    http.request.mockResolvedValue({ status: 200, data: 'x' });
    expect(await android.post(REQUEST)).toMatchObject({ body: 'x' });
  });

  it.each([
    ['SocketTimeoutException', 'timeout'],
    ['UnknownHostException', 'unreachable'],
    ['ConnectException', 'unreachable'],
  ])('explains a %s', async (code, problem) => {
    http.request.mockRejectedValue(javaError(code));
    expect(await problemOf(android.post(REQUEST))).toBe(problem);
  });

  it('reads a list', async () => {
    http.request.mockResolvedValueOnce({ status: 200, data: ['parsed'] });
    expect(await android.get({ url: 'https://example.org/list.json' })).toEqual({
      status: 200,
      body: '["parsed"]',
    });
    expect(http.request.mock.calls[0]?.[0]).toMatchObject({ method: 'GET' });
    http.request.mockResolvedValueOnce({ status: 404, data: 'gone' });
    expect(await android.get({ url: 'https://example.org/list.json' })).toEqual({
      status: 404,
      body: 'gone',
    });
  });

  it('downloads straight into a file, and only reports its own progress', async () => {
    const remove = vi.fn(() => Promise.resolve());
    let report: (status: unknown) => void = () => undefined;
    plugin.addListener.mockImplementation((_: string, listener: typeof report) => {
      report = listener;
      return Promise.resolve({ remove });
    });
    const url = 'https://example.org/a.db';
    const destination = 'app-files/incoming/dictionary.db';
    plugin.downloadFile.mockImplementation(() => {
      report({ destination: 'app-files/incoming/other', received: 1, total: 1 });
      report({ destination, received: 5, total: 10 });
      report({ destination, received: 6, total: -1 });
      return Promise.resolve();
    });
    const onProgress = vi.fn();
    await android.download({ url }, 'incoming/dictionary.db', onProgress);
    expect(plugin.downloadFile).toHaveBeenCalledExactlyOnceWith({ url, destination });
    expect(plugin.addListener.mock.calls[0]?.[0]).toBe('downloadProgress');
    expect(onProgress.mock.calls).toEqual([
      [5, 10],
      [6, null],
    ]);

    plugin.downloadFile.mockRejectedValue(javaError('NOT_FOUND'));
    expect(await problemOf(android.download({ url }, 'incoming/a', onProgress))).toBe('not-found');
    expect(remove).toHaveBeenCalledTimes(2);
    plugin.downloadFile.mockRejectedValue(javaError('TIMEOUT'));
    expect(await problemOf(android.download({ url }, 'incoming/a', onProgress))).toBe('timeout');
    expect(plugin.cancelDownload).not.toHaveBeenCalled();
  });

  it('sends a token only as a header, and never follows a redirect with it', async () => {
    const url = 'http://192.168.1.20:8096/x';
    const request = { url, headers: TOKEN, followRedirects: false };
    const calls = {
      GET: () => android.get(request),
      POST: () => android.post(request),
      PUT: () => android.put({ ...request, body: '{}' }),
      DELETE: () => android.delete(request),
    };
    for (const [method, call] of Object.entries(calls)) {
      http.request.mockReset().mockResolvedValue({ status: 404, data: { error: 'none' } });
      expect(await call()).toEqual({ status: 404, body: '{"error":"none"}' });
      expect(http.request).toHaveBeenCalledExactlyOnceWith({
        url,
        method,
        headers: TOKEN,
        ...(method === 'PUT' && { data: '{}' }),
        disableRedirects: true,
        connectTimeout: 10_000,
        readTimeout: 30_000,
      });
    }

    // Android breaks long base64 texts into lines.
    http.request.mockReset().mockResolvedValue({ status: 200, data: 'AQID\nBA==\n' });
    expect(await android.getBytes(request)).toEqual(Uint8Array.of(1, 2, 3, 4));
    expect(http.request.mock.calls[0]?.[0]).toMatchObject({
      method: 'GET',
      headers: TOKEN,
      disableRedirects: true,
      responseType: 'blob',
    });

    await android.download(request, 'incoming/a', () => undefined);
    expect(plugin.downloadFile).toHaveBeenCalledExactlyOnceWith({
      url,
      destination: 'app-files/incoming/a',
      headers: TOKEN,
      followRedirects: false,
    });
  });

  it.each([
    [401, 'UNAUTHORIZED', 'unauthorized'],
    [403, 'FORBIDDEN', 'forbidden'],
    [302, 'MOVED', 'moved'],
    [404, 'NOT_FOUND', 'not-found'],
  ])('explains why there is no file after status %i', async (status, code, problem) => {
    http.request.mockResolvedValue({ status, data: 'secret' });
    expect(await problemOf(android.getBytes({ url: DEEPL }))).toBe(problem);
    plugin.downloadFile.mockRejectedValue(javaError(code));
    expect(await problemOf(android.download({ url: DEEPL }, 'incoming/a', vi.fn()))).toBe(problem);
  });

  it('asks for the local network whatever the request is', async () => {
    const request = { url: 'http://192.168.1.20:8096/x', headers: TOKEN };
    const calls = [
      () => android.get(request),
      () => android.post(request),
      () => android.put(request),
      () => android.delete(request),
      () => android.getBytes(request),
      () => android.download(request, 'incoming/a', vi.fn()),
    ];
    for (const call of calls) {
      plugin.requestLocalNetworkAccess.mockReset().mockResolvedValue({ granted: false });
      expect(await problemOf(call())).toBe('no-local-access');
      expect(plugin.requestLocalNetworkAccess).toHaveBeenCalledExactlyOnceWith({
        host: '192.168.1.20',
      });
    }
    expect(http.request).not.toHaveBeenCalled();
    expect(plugin.downloadFile).not.toHaveBeenCalled();
  });

  it('keeps messages to the app out of the log of the phone', () => {
    // They contain keys and tokens.
    expect(capacitorConfig.loggingBehavior).toBe('none');
  });

  it('stops the download of the app itself', async () => {
    const controller = new AbortController();
    const { signal } = controller;
    plugin.downloadFile.mockImplementation(
      () =>
        new Promise((_, reject) => {
          plugin.cancelDownload.mockImplementation(() => {
            reject(javaError('CANCELLED'));
            return Promise.resolve();
          });
          controller.abort();
        }),
    );
    const download = android.download(
      { url: 'https://example.org/' },
      'incoming/a',
      vi.fn(),
      signal,
    );
    await expect(download).rejects.toMatchObject({ name: 'AbortError' });
    const destination = 'app-files/incoming/a';
    expect(plugin.cancelDownload).toHaveBeenCalledExactlyOnceWith({ destination });

    plugin.downloadFile.mockClear();
    const late = android.download({ url: 'https://example.org/' }, 'incoming/a', vi.fn(), signal);
    await expect(late).rejects.toBe(signal.reason);
    expect(plugin.downloadFile).not.toHaveBeenCalled();
  });
});
