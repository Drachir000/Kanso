export type HttpProblem =
  /** No connection, or nobody answers there. Browsers do not say if they did not allow it. */
  | 'unreachable'
  /** Browsers never allow this one. */
  | 'blocked'
  | 'timeout'
  /** Android has not allowed access to the local network. */
  | 'no-local-access'
  /** The server does not know who is asking, or not any more. */
  | 'unauthorized'
  /** The server knows who is asking, and does not allow it. */
  | 'forbidden'
  /** The server says that it is somewhere else, and the request must not go there. */
  | 'moved'
  /** The server has no such file. */
  | 'not-found';

/** Never says more than this, because requests contain keys. */
export class HttpError extends Error {
  override readonly name = 'HttpError';

  constructor(readonly reason: HttpProblem) {
    super(`The request failed: ${reason}`);
  }
}

export interface HttpRequest {
  /** Never contains a key, since servers write addresses into their logs. */
  url: string;
  headers?: Record<string, string>;
  /** Only for `post` and `put`. */
  body?: string;
  /**
   * True unless said otherwise. Must be false for a request with a token. Android sends the same
   * headers to the next address, even if that belongs to somebody else.
   */
  followRedirects?: boolean;
}

export interface HttpAnswer {
  status: number;
  body: string;
}

/** `total` is null if the server does not say how large the file is. */
export type DownloadProgress = (received: number, total: number | null) => void;

/**
 * The only way to the network, and only used for what the reader has asked for or set up. Contract
 * from SPEC.md §4. Everything rejects with an `HttpError`.
 */
export interface HttpAdapter {
  /** Like the next three, also resolves if the server reports a problem. */
  get(request: HttpRequest): Promise<HttpAnswer>;
  post(request: HttpRequest): Promise<HttpAnswer>;
  put(request: HttpRequest): Promise<HttpAnswer>;
  delete(request: HttpRequest): Promise<HttpAnswer>;
  /** A small file, such as a cover. Rejects if the server does not send it. */
  getBytes(request: HttpRequest): Promise<Uint8Array>;
  /**
   * Saves a file to a path in the app files. If `signal` ends the download, nothing is left behind,
   * and this rejects with the reason of the signal.
   */
  download(
    request: HttpRequest,
    appFile: string,
    onProgress: DownloadProgress,
    signal?: AbortSignal,
  ): Promise<void>;
}

/** Translating a long passage on a small computer takes a while. */
export const ANSWER_TIMEOUT_MS = 30_000;

export const isSuccess = (status: number): boolean => status >= 200 && status <= 299;

/** Why there is no file, by the status of the answer. */
export function problemOfStatus(status: number): HttpProblem {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  return status >= 300 && status <= 399 ? 'moved' : 'not-found';
}
