import { DatabaseSync } from 'node:sqlite';
import { GuardedDatabase, type ExecuteResult } from '../../src/adapters/database/guarded-database';
import type { SQLValue } from '../../src/adapters/database/types';

/**
 * A real on-disk database using Node's built-in SQLite. In-memory databases cannot use WAL,
 * so this is how unit tests cover the journal mode.
 */
export class NodeFileDatabase extends GuardedDatabase {
  private db: DatabaseSync | null = null;

  constructor(private readonly path: string) {
    super();
  }

  async init(): Promise<void> {
    this.db = new DatabaseSync(this.path, { enableForeignKeyConstraints: false });
    await this.applyConnectionPragmas('wal');
  }

  close(): Promise<void> {
    this.db?.close();
    this.db = null;
    return Promise.resolve();
  }

  protected async runExecute(statement: string, params: SQLValue[]): Promise<ExecuteResult> {
    const result = await Promise.resolve(
      this.require()
        .prepare(statement)
        .run(...params),
    );
    return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
  }

  protected async runQuery(
    statement: string,
    params: SQLValue[],
  ): Promise<Record<string, unknown>[]> {
    return Promise.resolve(
      this.require()
        .prepare(statement)
        .all(...params),
    );
  }

  private require(): DatabaseSync {
    if (!this.db) throw new Error('The database is not open');
    return this.db;
  }
}
