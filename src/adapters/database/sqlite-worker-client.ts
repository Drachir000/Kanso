import type { SqliteCommand, SqliteResponse } from './sqlite-messages';
import { DatabaseOpenError } from './types';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/** Talks to one instance of `sqlite.worker.ts`, which starts right away. */
export class SqliteWorkerClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, PendingCall>();
  private nextId = 1;
  /** Why nothing can be sent any more. */
  private failure: Error | null = null;

  constructor(name: string) {
    this.worker = new Worker(new URL('../../workers/sqlite.worker.ts', import.meta.url), {
      type: 'module',
      name,
    });
    this.worker.addEventListener('message', (event: MessageEvent<SqliteResponse>) =>
      this.settle(event.data),
    );
    this.worker.addEventListener('error', (event) =>
      this.fail(new DatabaseOpenError('open-failed', event.message || 'Database worker failed')),
    );
  }

  /** False once the worker has crashed or was ended. */
  get isUsable(): boolean {
    return this.failure === null;
  }

  /**
   * The result type follows the command, as defined by the handler in `sqlite.worker.ts`. What is in
   * `transfer` is moved to the worker instead of copied.
   */
  send<T>(command: SqliteCommand, transfer: Transferable[] = []): Promise<T> {
    if (this.failure) return Promise.reject(this.failure);
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
      this.worker.postMessage({ ...command, id }, transfer);
    });
  }

  terminate(reason: string): void {
    this.worker.terminate();
    this.fail(new Error(reason));
  }

  private settle(response: SqliteResponse): void {
    const call = this.pending.get(response.id);
    if (!call) return;
    this.pending.delete(response.id);

    if (response.ok) {
      call.resolve(response.value);
      return;
    }
    const { message, code } = response.error;
    call.reject(code ? new DatabaseOpenError(code, message) : new Error(message));
  }

  private fail(error: Error): void {
    this.failure ??= error;
    for (const call of this.pending.values()) call.reject(error);
    this.pending.clear();
  }
}
