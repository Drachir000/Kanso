import { CapacitorHttp } from '@capacitor/core';
import { appFileLocation } from '@/adapters/filesystem/app-file-location';
import { errorCode, KansoNative, orFallback } from '@/adapters/native/kanso-native';
import {
  ANSWER_TIMEOUT_MS,
  HttpError,
  type DownloadProgress,
  type HttpAdapter,
  type HttpRequest,
} from './types';

const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Requests of the app itself. The rules for web pages do not apply to them, so they reach every
 * service, and servers at home that only speak plain HTTP.
 */
export class AndroidHttp implements HttpAdapter {
  async post({ url, headers, body }: HttpRequest): Promise<{ status: number; body: string }> {
    await requireAccess(url);
    const response = await guarded(
      CapacitorHttp.request({
        url,
        method: 'POST',
        headers,
        data: body,
        connectTimeout: CONNECT_TIMEOUT_MS,
        readTimeout: ANSWER_TIMEOUT_MS,
      }),
    );
    return { status: response.status, body: textOf(response.data) };
  }

  async get(url: string): Promise<string> {
    await requireAccess(url);
    const response = await guarded(
      CapacitorHttp.request({
        url,
        method: 'GET',
        connectTimeout: CONNECT_TIMEOUT_MS,
        readTimeout: ANSWER_TIMEOUT_MS,
      }),
    );
    if (response.status < 200 || response.status > 299) throw new HttpError('not-found');
    return textOf(response.data);
  }

  /** Goes straight to the file, however large it is. */
  async download(
    url: string,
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
      await guarded(KansoNative.downloadFile({ url, destination }));
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
      await progress.remove();
    }
  }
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
      case 'NOT_FOUND':
        throw new HttpError('not-found');
      default:
        throw new HttpError('unreachable');
    }
  }
}
