import { GuardedDatabase, type ExecuteResult } from './guarded-database';
import type { SqliteOpenResult } from './sqlite-messages';
import { SqliteWorkerClient } from './sqlite-worker-client';
import { loadSqlite, SqliteWasmEngine } from './sqlite-wasm-engine';
import type { DatabasePersistence, SQLValue } from './types';

/** SQLite WASM in a worker, stored in the browser's private file system (OPFS). */
export class WebDatabase extends GuardedDatabase {
  private client: SqliteWorkerClient | null = null;
  private storage: DatabasePersistence = 'persistent';

  constructor(private readonly name = 'kanso') {
    super();
  }

  /** `memory` when the browser offers no persistent storage. Valid after `init()`. */
  get persistence(): DatabasePersistence {
    return this.storage;
  }

  async init(): Promise<void> {
    const client = new SqliteWorkerClient('kanso-sqlite');
    this.client = client;
    try {
      const { persistence } = await client.send<SqliteOpenResult>({
        type: 'open',
        name: this.name,
      });
      this.storage = persistence;
      await this.applyConnectionPragmas(persistence === 'persistent' ? 'wal' : 'memory');
    } catch (error) {
      this.terminate();
      throw error;
    }
  }

  async close(): Promise<void> {
    if (!this.client) return;
    await this.client.send({ type: 'close' });
    this.terminate();
  }

  protected runExecute(statement: string, params: SQLValue[]): Promise<ExecuteResult> {
    return this.requireClient().send({ type: 'execute', statement, params });
  }

  protected runQuery(statement: string, params: SQLValue[]): Promise<Record<string, unknown>[]> {
    return this.requireClient().send({ type: 'query', statement, params });
  }

  private requireClient(): SqliteWorkerClient {
    if (!this.client) throw new Error('The database is not open');
    return this.client;
  }

  private terminate(): void {
    this.client?.terminate('The database was closed');
    this.client = null;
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
