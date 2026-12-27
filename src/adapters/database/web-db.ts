import { GuardedDatabase, type ExecuteResult } from './guarded-database';
import type { SqliteCommand, SqliteOpenResult, SqliteResponse } from './sqlite-messages';
import { loadSqlite, SqliteWasmEngine } from './sqlite-wasm-engine';
import { DatabaseOpenError, type DatabasePersistence, type SQLValue } from './types';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/** SQLite WASM in a worker, stored in the browser's private file system (OPFS). */
export class WebDatabase extends GuardedDatabase {
  private worker: Worker | null = null;
  private readonly pending = new Map<number, PendingCall>();
  private nextId = 1;
  private storage: DatabasePersistence = 'persistent';

  constructor(private readonly name = 'kanso') {
    super();
  }

  /** `memory` when the browser offers no persistent storage. Valid after `init()`. */
  get persistence(): DatabasePersistence {
    return this.storage;
  }

  async init(): Promise<void> {
    this.worker = new Worker(new URL('../../workers/sqlite.worker.ts', import.meta.url), {
      type: 'module',
      name: 'kanso-sqlite',
    });
    this.worker.addEventListener('message', (event: MessageEvent<SqliteResponse>) =>
      this.settle(event.data),
    );
    this.worker.addEventListener('error', (event) =>
      this.failAll(new DatabaseOpenError('open-failed', event.message || 'Database worker failed')),
    );

    try {
      const { persistence } = await this.send<SqliteOpenResult>({ type: 'open', name: this.name });
      this.storage = persistence;
      await this.applyConnectionPragmas(persistence === 'persistent' ? 'wal' : 'memory');
    } catch (error) {
      this.terminate();
      throw error;
    }
  }

  async close(): Promise<void> {
    if (!this.worker) return;
    await this.send({ type: 'close' });
    this.terminate();
  }

  protected runExecute(statement: string, params: SQLValue[]): Promise<ExecuteResult> {
    return this.send({ type: 'execute', statement, params });
  }

  protected runQuery(statement: string, params: SQLValue[]): Promise<Record<string, unknown>[]> {
    return this.send({ type: 'query', statement, params });
  }

  /** The result type follows the command, as defined by the handler in `sqlite.worker.ts`. */
  private send<T>(command: SqliteCommand): Promise<T> {
    const { worker } = this;
    if (!worker) return Promise.reject(new Error('The database is not open'));

    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
      worker.postMessage({ ...command, id });
    });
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

  private failAll(error: Error): void {
    for (const call of this.pending.values()) call.reject(error);
    this.pending.clear();
  }

  private terminate(): void {
    this.worker?.terminate();
    this.worker = null;
    this.failAll(new Error('The database was closed'));
  }
}

/** The same SQLite build without worker or storage. Used by unit tests. */
export class MemoryDatabase extends GuardedDatabase {
  private engine: SqliteWasmEngine | null = null;

  async init(): Promise<void> {
    const sqlite = await loadSqlite();
    this.engine = new SqliteWasmEngine(sqlite, new sqlite.oo1.DB(':memory:'));
    await this.applyConnectionPragmas('memory');
  }

  async close(): Promise<void> {
    this.engine?.close();
    this.engine = null;
    return Promise.resolve();
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- turns sync throws into rejections
  protected async runExecute(statement: string, params: SQLValue[]): Promise<ExecuteResult> {
    return this.requireEngine().execute(statement, params);
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- turns sync throws into rejections
  protected async runQuery(
    statement: string,
    params: SQLValue[],
  ): Promise<Record<string, unknown>[]> {
    return this.requireEngine().query(statement, params);
  }

  private requireEngine(): SqliteWasmEngine {
    if (!this.engine) throw new Error('The database is not open');
    return this.engine;
  }
}
