import { CapacitorHttp } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { appFileLocation } from '@/adapters/filesystem/app-file-location';
import { errorCode, KansoNative, orFallback } from '@/adapters/native/kanso-native';
import { ANSWER_TIMEOUT_MS, HttpError, type HttpAdapter, type HttpRequest } from './types';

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
    // JSON has already been read, everything else is still a text.
    const data: unknown = response.data;
    return {
      status: response.status,
      body: typeof data === 'string' ? data : JSON.stringify(data),
    };
  }

  /** Goes straight to the file, however large it is. */
  async download(
    url: string,
    appFile: string,
    onProgress: (received: number, total: number | null) => void,
  ): Promise<void> {
    await requireAccess(url);
    const target = appFileLocation(appFile);
    const folder = { ...target, path: target.path.replace(/\/[^/]*$/, '') };
    // Rejects if it exists.
    await Filesystem.mkdir({ ...folder, recursive: true }).catch(() => undefined);
    // The successor of both is a plugin of its own, which would do the same. See docs/DECISIONS.md 057.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    const progress = await Filesystem.addListener('progress', (status) => {
      if (status.url !== url) return;
      onProgress(status.bytes, status.contentLength > 0 ? status.contentLength : null);
    });
    try {
      await guarded(
        // eslint-disable-next-line @typescript-eslint/no-deprecated
        Filesystem.downloadFile({
          ...target,
          url,
          progress: true,
          connectTimeout: CONNECT_TIMEOUT_MS,
          readTimeout: ANSWER_TIMEOUT_MS,
        }),
      );
    } finally {
      await progress.remove();
    }
  }
}

/** Android asks the reader the first time that a server in the local network is used. */
async function requireAccess(url: string): Promise<void> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const access = orFallback(KansoNative.requestLocalNetworkAccess({ host }), { granted: true });
  if (!(await guarded(access)).granted) throw new HttpError('no-local-access');
}

/** The original errors may contain the address, and Android names them after the Java class. */
async function guarded<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    switch (errorCode(error)) {
      case 'SocketTimeoutException':
        throw new HttpError('timeout');
      case 'FileNotFoundException':
        throw new HttpError('not-found');
      default:
        throw new HttpError('unreachable');
    }
  }
}
