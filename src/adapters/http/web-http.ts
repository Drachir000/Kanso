import type { FileSystemAdapter } from '@/adapters/filesystem/types';
import { readWithSize } from '@/adapters/read-response';
import { relayPathOf } from '@/core/dictionary-sources';
import {
  ANSWER_TIMEOUT_MS,
  HttpError,
  type DownloadProgress,
  type HttpAdapter,
  type HttpRequest,
} from './types';

/**
 * Services that refuse requests from web pages, and where Kanso's own server passes them on. Has to
 * match `vite.config.ts`. Dictionaries have a list of their own, see `dictionary-sources.ts`.
 */
const RELAYS: Readonly<Record<string, string>> = {
  'https://api-free.deepl.com/': '/relay/deepl/',
};

const findRelay = (url: string): string | null => {
  const [service, relay] = Object.entries(RELAYS).find(([start]) => url.startsWith(start)) ?? [];
  if (service !== undefined && relay !== undefined) return url.replace(service, relay);
  return relayPathOf(url);
};

/** Requests of the browser, which only reach servers that agree to that. */
export class WebHttp implements HttpAdapter {
  constructor(private readonly files: Pick<FileSystemAdapter, 'writeAppFile'>) {}

  async post({ url, headers, body }: HttpRequest): Promise<{ status: number; body: string }> {
    const relay = findRelay(url);
    const response = await send(relay ?? url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    });
    const isJson = /\bjson\b/i.test(response.headers.get('content-type') ?? '');
    if (relay !== null && !isJson) throw withoutRelayAnswer(response);
    return { status: response.status, body: await guarded(response.text()) };
  }

  async get(url: string): Promise<string> {
    const response = await send(url, { signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
    if (!response.ok) throw new HttpError('not-found');
    return guarded(response.text());
  }

  async download(
    url: string,
    appFile: string,
    onProgress: DownloadProgress,
    signal?: AbortSignal,
  ): Promise<void> {
    try {
      await this.save(url, appFile, onProgress, signal);
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    }
  }

  private async save(
    url: string,
    appFile: string,
    onProgress: DownloadProgress,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const relay = findRelay(url);
    const response = await send(relay ?? url, signal ? { signal } : {});
    // None of the files that a relay passes on is a page.
    const isPage = /\bhtml\b/i.test(response.headers.get('content-type') ?? '');
    if (relay !== null && (isPage || response.status >= 500)) throw withoutRelayAnswer(response);
    if (!response.ok) throw new HttpError('not-found');
    // What arrives is larger than this if the server has packed it.
    const isPacked = response.headers.has('content-encoding');
    const size = isPacked ? 0 : Number(response.headers.get('content-length') ?? 0);
    const report = (received: number) => onProgress(received, size > 0 ? size : null);
    const bytes = await guarded(readWithSize(response, size, report));
    signal?.throwIfAborted();
    await this.files.writeAppFile(appFile, bytes);
  }
}

/** Either the relay could not reach the service, or the app comes from a server without one. */
const withoutRelayAnswer = ({ status }: Response) =>
  new HttpError(status >= 500 ? 'unreachable' : 'blocked');

/** Neither the address nor the key may be sent anywhere else. */
const send = (url: string, options: RequestInit): Promise<Response> =>
  guarded(fetch(url, { ...options, credentials: 'omit', referrerPolicy: 'no-referrer' }));

/** The original errors contain the address, and are not needed for anything. */
async function guarded<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    const isLate = error instanceof DOMException && error.name === 'TimeoutError';
    throw new HttpError(isLate ? 'timeout' : 'unreachable');
  }
}
