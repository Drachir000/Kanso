import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidHttp } from '@/adapters/http/android-http';
import { HttpError } from '@/adapters/http/types';
import { WebHttp } from '@/adapters/http/web-http';

const { plugin, http, filesystem } = vi.hoisted(() => ({
  plugin: { requestLocalNetworkAccess: vi.fn() },
  http: { request: vi.fn() },
  filesystem: { mkdir: vi.fn(), downloadFile: vi.fn(), addListener: vi.fn() },
}));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => plugin, CapacitorHttp: http }));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: filesystem,
  Directory: { Data: 'DATA' },
}));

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
    await web.download('https://example.org/a.db', 'incoming/a', onProgress);
    expect(writeAppFile).toHaveBeenCalledExactlyOnceWith('incoming/a', bytes);
    expect(onProgress).toHaveBeenLastCalledWith(3, 3);

    // The size is that of the packed file.
    const packed = { 'content-length': '2', 'content-encoding': 'gzip' };
    answer.mockResolvedValueOnce(new Response(bytes, { headers: packed }));
    await web.download('https://example.org/a.db', 'incoming/a', onProgress);
    expect(onProgress).toHaveBeenLastCalledWith(3, null);

    answer.mockResolvedValueOnce(new Response('gone', { status: 404 }));
    writeAppFile.mockClear();
    const missing = web.download('https://example.org/a.db', 'incoming/a', onProgress);
    expect(await problemOf(missing)).toBe('not-found');
    expect(writeAppFile).not.toHaveBeenCalled();
  });
});

describe('on Android', () => {
  const android = new AndroidHttp();
  const javaError = (code: string) => Object.assign(new Error('secret deepl.com'), { code });
  beforeEach(() => {
    plugin.requestLocalNetworkAccess.mockReset().mockResolvedValue({ granted: true });
    http.request.mockReset();
    filesystem.mkdir.mockReset().mockRejectedValue(new Error('exists'));
    filesystem.downloadFile.mockReset().mockResolvedValue({});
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

  it('downloads straight into a file, and only reports its own progress', async () => {
    const remove = vi.fn(() => Promise.resolve());
    let report: (status: unknown) => void = () => undefined;
    filesystem.addListener.mockImplementation((_: string, listener: typeof report) => {
      report = listener;
      return Promise.resolve({ remove });
    });
    const url = 'https://example.org/a.db';
    filesystem.downloadFile.mockImplementation(() => {
      report({ url: 'https://example.org/other', bytes: 1, contentLength: 1 });
      report({ url, bytes: 5, contentLength: 10 });
      report({ url, bytes: 6, contentLength: -1 });
      return Promise.resolve({});
    });
    const onProgress = vi.fn();
    await android.download(url, 'incoming/dictionary.db', onProgress);
    expect(filesystem.downloadFile.mock.calls[0]?.[0]).toMatchObject({
      url,
      path: 'app-files/incoming/dictionary.db',
      directory: 'DATA',
      progress: true,
    });
    expect(onProgress.mock.calls).toEqual([
      [5, 10],
      [6, null],
    ]);

    filesystem.downloadFile.mockRejectedValue(javaError('FileNotFoundException'));
    expect(await problemOf(android.download(url, 'incoming/a', onProgress))).toBe('not-found');
    expect(remove).toHaveBeenCalledTimes(2);
  });
});
