export type HttpProblem =
  /** No connection, or nobody answers there. Browsers do not say if they did not allow it. */
  | 'unreachable'
  /** Browsers never allow this one. */
  | 'blocked'
  | 'timeout'
  /** Android has not allowed access to the local network. */
  | 'no-local-access'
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
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** `total` is null if the server does not say how large the file is. */
export type DownloadProgress = (received: number, total: number | null) => void;

/**
 * The only way to the network, and only used when the reader asks for something. Contract from
 * SPEC.md §4. Everything rejects with an `HttpError`.
 */
export interface HttpAdapter {
  /** Also resolves if the server reports a problem. */
  post(request: HttpRequest): Promise<{ status: number; body: string }>;
  /** A text from a server that lets everybody read it. */
  get(url: string): Promise<string>;
  /**
   * Saves a file to a path in the app files. If `signal` ends the download, nothing is left behind,
   * and this rejects with the reason of the signal.
   */
  download(
    url: string,
    appFile: string,
    onProgress: DownloadProgress,
    signal?: AbortSignal,
  ): Promise<void>;
}

/** Translating a long passage on a small computer takes a while. */
export const ANSWER_TIMEOUT_MS = 30_000;
