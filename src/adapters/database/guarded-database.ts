import { assertSingleStatement } from '@/core/sql-statement';
import type { DatabaseAdapter, SQLValue } from './types';

export interface ExecuteResult {
  changes: number;
  lastInsertRowId?: number | undefined;
}

/**
 * Rules shared by every platform:
 * - One SQL statement per call. Android silently ignores everything after the first one,
 *   so the web build rejects it too and the mistake shows up during development.
 * - Transactions run one after another, because each platform uses a single connection.
 */
export abstract class GuardedDatabase implements DatabaseAdapter {
  private transactionTail: Promise<unknown> = Promise.resolve();

  abstract init(): Promise<void>;
  abstract close(): Promise<void>;
  protected abstract runExecute(statement: string, params: SQLValue[]): Promise<ExecuteResult>;
  protected abstract runQuery(
    statement: string,
    params: SQLValue[],
  ): Promise<Record<string, unknown>[]>;

  protected async begin(): Promise<void> {
    await this.runExecute('BEGIN', []);
  }

  protected async commit(): Promise<void> {
    await this.runExecute('COMMIT', []);
  }

  protected async rollback(): Promise<void> {
    await this.runExecute('ROLLBACK', []);
  }

  async execute(
    statement: string,
    params: SQLValue[] = [],
  ): ReturnType<DatabaseAdapter['execute']> {
    assertSingleStatement(statement);
    const { changes, lastInsertRowId } = await this.runExecute(statement, params);

    // SQLite keeps reporting the previous write's numbers after statements that change no rows.
    if (!/^\s*(insert|replace|update|delete|with)\b/i.test(statement)) return { changes: 0 };
    return /^\s*(insert|replace)\b/i.test(statement) && lastInsertRowId !== undefined
      ? { changes, lastInsertRowId }
      : { changes };
  }

  async query<T = Record<string, unknown>>(
    statement: string,
    params: SQLValue[] = [],
  ): Promise<T[]> {
    assertSingleStatement(statement);
    // The caller names the row shape, as the locked interface has no runtime schema.
    return (await this.runQuery(statement, params)) as T[];
  }

  transaction<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.transactionTail.then(() => this.runTransaction(fn));
    this.transactionTail = result.catch(() => undefined);
    return result;
  }

  private async runTransaction<T>(fn: () => Promise<T>): Promise<T> {
    await this.begin();
    try {
      const value = await fn();
      await this.commit();
      return value;
    } catch (error) {
      try {
        await this.rollback();
      } catch {
        // SQLite may already have rolled back by itself. The original error matters more.
      }
      throw error;
    }
  }

  /** Enables WAL and foreign keys, and fails if SQLite did not actually apply them. */
  protected async applyConnectionPragmas(expectedJournalMode: 'wal' | 'memory'): Promise<void> {
    // These run through query() because SQLCipher rejects row-returning PRAGMAs in execute calls.
    const [journal] = await this.query<{ journal_mode: string }>('PRAGMA journal_mode = WAL');
    if (journal?.journal_mode !== expectedJournalMode) {
      throw new Error(
        `Expected journal mode ${expectedJournalMode} but got ${journal?.journal_mode ?? 'none'}`,
      );
    }

    await this.query('PRAGMA foreign_keys = ON');
    const [foreignKeys] = await this.query<{ foreign_keys: number }>('PRAGMA foreign_keys');
    if (foreignKeys?.foreign_keys !== 1) throw new Error('Could not enable foreign keys');
  }
}
