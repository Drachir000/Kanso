import { CapacitorHttp, type HttpOptions, type HttpResponse } from '@capacitor/core';
import { base64ToBytes } from '@/adapters/base64';
import { appFileLocation } from '@/adapters/filesystem/app-file-location';
import { errorCode, KansoNative, orFallback } from '@/adapters/native/kanso-native';
import {
  ANSWER_TIMEOUT_MS,
  HttpError,
  isSuccess,
  problemOfStatus,
  type DownloadProgress,
  type HttpAdapter,
  type HttpAnswer,
  type HttpRequest,
} from './types';

const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Requests of the app itself. The rules for web pages do not apply to them, so they reach every
 * service, and servers at home that only speak plain HTTP.
 */
export class AndroidHttp implements HttpAdapter {
  get(request: HttpRequest): Promise<HttpAnswer> {
    return answerOf('GET', request);
  }

  post(request: HttpRequest): Promise<HttpAnswer> {
    return answerOf('POST', request);
  }

  put(request: HttpRequest): Promise<HttpAnswer> {
    return answerOf('PUT', request);
  }

  delete(request: HttpRequest): Promise<HttpAnswer> {
    return answerOf('DELETE', request);
  }

  async getBytes(request: HttpRequest): Promise<Uint8Array> {
    // Arrives in base64, because messages from the app are texts.
    const response = await send('GET', request, { responseType: 'blob' });
    if (!isSuccess(response.status)) throw new HttpError(problemOfStatus(response.status));
    const data: unknown = response.data;
    return base64ToBytes(typeof data === 'string' ? data : '');
  }

  /** Goes straight to the file, however large it is. */
  async download(
    { url, headers, followRedirects }: HttpRequest,
    appFile: string,
    onProgress: DownloadProgress,
    signal?: AbortSignal,
  ): Promise<void> {
    await requireAccess(url);
    signal?.throwIfAborted();
    const destination = appFileLocation(appFile).path;
    const progress = await KansoNative.addListener('downloadProgress', (status) => {
      if (status.destination !== destination) return;
      onProgress(status.received, status.total > 0 ? status.total : null);
    });
    const cancel = () =>
      void KansoNative.cancelDownload({ destination }).catch((error: unknown) =>
        console.error('Could not stop the download', errorCode(error)),
      );
    signal?.addEventListener('abort', cancel);
    try {
      await guarded(
        KansoNative.downloadFile({
          url,
          destination,
          ...(headers && { headers }),
          ...(followRedirects !== undefined && { followRedirects }),
        }),
      );
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
      await progress.remove();
    }
  }
}

async function answerOf(method: string, request: HttpRequest): Promise<HttpAnswer> {
  const response = await send(method, request);
  return { status: response.status, body: textOf(response.data) };
}

async function send(
  method: string,
  { url, headers, body, followRedirects = true }: HttpRequest,
  options: Pick<HttpOptions, 'responseType'> = {},
): Promise<HttpResponse> {
  await requireAccess(url);
  return guarded(
    CapacitorHttp.request({
      url,
      method,
      ...(headers && { headers }),
      ...(body !== undefined && { data: body }),
      ...(!followRedirects && { disableRedirects: true }),
      ...options,
      connectTimeout: CONNECT_TIMEOUT_MS,
      readTimeout: ANSWER_TIMEOUT_MS,
    }),
  );
}

/** JSON has already been read, everything else is still a text. */
const textOf = (data: unknown): string => (typeof data === 'string' ? data : JSON.stringify(data));

/** Android asks the reader the first time that a server in the local network is used. */
async function requireAccess(url: string): Promise<void> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const access = orFallback(KansoNative.requestLocalNetworkAccess({ host }), { granted: true });
  if (!(await guarded(access)).granted) throw new HttpError('no-local-access');
}

/** The original errors may contain the address. Capacitor names them after the Java class. */
async function guarded<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    switch (errorCode(error)) {
      case 'SocketTimeoutException':
      case 'TIMEOUT':
        throw new HttpError('timeout');
      case 'UNAUTHORIZED':
        throw new HttpError('unauthorized');
      case 'FORBIDDEN':
        throw new HttpError('forbidden');
      case 'MOVED':
        throw new HttpError('moved');
      case 'NOT_FOUND':
        throw new HttpError('not-found');
      default:
        throw new HttpError('unreachable');
    }
  }
}
