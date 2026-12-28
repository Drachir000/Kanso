import { HttpError, problemOfStatus, type HttpRequest } from '../../src/adapters/http/types';
import type { FakeAnswer, FakeJellyfin } from '../fixtures/fake-jellyfin';
import type { TestAdapters } from './test-adapters';

export interface Network {
  /** Nobody answers any more. */
  isOffline: boolean;
}

/** Lets all requests of the app reach the server, without a network. */
export function connectTo(server: FakeJellyfin, { http, fileSystem }: TestAdapters): Network {
  const network: Network = { isOffline: false };
  const ask = (method: string, { url, headers = {}, body = '' }: HttpRequest): FakeAnswer => {
    if (network.isOffline || !url.startsWith(server.baseUrl)) throw new HttpError('unreachable');
    return server.answer({ method, url, headers, body });
  };
  const textOf = ({ body }: FakeAnswer) =>
    typeof body === 'string' ? body : new TextDecoder().decode(body);
  const fileOf = ({ status, body }: FakeAnswer) => {
    if (status !== 200) throw new HttpError(problemOfStatus(status));
    return typeof body === 'string' ? new TextEncoder().encode(body) : body.slice();
  };

  for (const method of ['get', 'post', 'put', 'delete'] as const) {
    http[method].mockImplementation(async (request) => {
      const answer = ask(method.toUpperCase(), request);
      return Promise.resolve({ status: answer.status, body: textOf(answer) });
    });
  }
  http.getBytes.mockImplementation(async (request) => Promise.resolve(fileOf(ask('GET', request))));
  http.download.mockImplementation(async (request, appFile, onProgress, signal) => {
    const bytes = fileOf(ask('GET', request));
    onProgress(1, bytes.length);
    // The real ones notice that between two pieces.
    signal?.throwIfAborted();
    onProgress(bytes.length, bytes.length);
    await fileSystem.writeAppFile(appFile, bytes);
  });
  return network;
}
