import type { FileSystemAdapter } from '@/adapters/filesystem/types';
import { readWithSize } from '@/adapters/read-response';
import { relayPathOf } from '@/core/dictionary-sources';
import {
  ANSWER_TIMEOUT_MS,
  HttpError,
  problemOfStatus,
  type DownloadProgress,
  type HttpAdapter,
  type HttpAnswer,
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

  get(request: HttpRequest): Promise<HttpAnswer> {
    return answerOf('GET', request);
  }

  async post(request: HttpRequest): Promise<HttpAnswer> {
    const relay = findRelay(request.url);
    if (relay === null) return answerOf('POST', request);
    const response = await send('POST', { ...request, url: relay }, answerTimeout());
    const isJson = /\bjson\b/i.test(response.headers.get('content-type') ?? '');
    if (!isJson) throw withoutRelayAnswer(response);
    return { status: response.status, body: await guarded(response.text()) };
  }

  put(request: HttpRequest): Promise<HttpAnswer> {
    return answerOf('PUT', request);
  }

  delete(request: HttpRequest): Promise<HttpAnswer> {
    return answerOf('DELETE', request);
  }

  async getBytes(request: HttpRequest): Promise<Uint8Array> {
    const response = await send('GET', request, answerTimeout());
    if (!response.ok) throw new HttpError(problemOfStatus(response.status));
    return new Uint8Array(await guarded(response.arrayBuffer()));
  }

  async download(
    request: HttpRequest,
    appFile: string,
    onProgress: DownloadProgress,
    signal?: AbortSignal,
  ): Promise<void> {
    try {
      await this.save(request, appFile, onProgress, signal);
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    }
  }

  private async save(
    request: HttpRequest,
    appFile: string,
    onProgress: DownloadProgress,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const relay = findRelay(request.url);
    const response = await send('GET', { ...request, url: relay ?? request.url }, signal);
    // None of the files that a relay passes on is a page.
    const isPage = /\bhtml\b/i.test(response.headers.get('content-type') ?? '');
    if (relay !== null && (isPage || response.status >= 500)) throw withoutRelayAnswer(response);
    if (!response.ok) throw new HttpError(problemOfStatus(response.status));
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

const answerTimeout = () => AbortSignal.timeout(ANSWER_TIMEOUT_MS);

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function answerOf(method: Method, request: HttpRequest): Promise<HttpAnswer> {
  const response = await send(method, request, answerTimeout());
  return { status: response.status, body: await guarded(response.text()) };
}

/** Neither the address nor the key may be sent anywhere else. */
async function send(
  method: Method,
  { url, headers, body, followRedirects = true }: HttpRequest,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const response = await guarded(
    fetch(url, {
      method,
      ...(headers && { headers }),
      ...(body !== undefined && { body }),
      ...(signal && { signal }),
      ...(!followRedirects && { redirect: 'manual' }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    }),
  );
  // Browsers do not even tell the status of an answer that they were told not to follow.
  if (response.type === 'opaqueredirect') throw new HttpError('moved');
  return response;
}

/** The original errors contain the address, and are not needed for anything. */
async function guarded<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    const isLate = error instanceof DOMException && error.name === 'TimeoutError';
    throw new HttpError(isLate ? 'timeout' : 'unreachable');
  }
}
