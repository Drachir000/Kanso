export type SQLValue = string | number | null | Uint8Array;

/** Contract from SPEC.md §4. */
export interface DatabaseAdapter {
  /** Opens the connection with WAL and foreign keys enabled. Does not run migrations. */
  init(): Promise<void>;
  /** Runs exactly ONE SQL statement. */
  execute(
    statement: string,
    params?: SQLValue[],
  ): Promise<{ changes: number; lastInsertRowId?: number }>;
  /** Runs exactly ONE SQL statement and returns its rows. */
  query<T = Record<string, unknown>>(statement: string, params?: SQLValue[]): Promise<T[]>;
  /**
   * Runs `fn` between BEGIN and COMMIT, or ROLLBACK if it throws. Concurrent calls queue up.
   * Never nest them: the inner call would wait for the outer one forever.
   */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Whether data survives closing the app. */
export type DatabasePersistence = 'persistent' | 'memory';

export type DatabaseErrorCode =
  /** Another tab or window holds the database. */
  | 'in-use'
  /** The file was written by a newer version of the app. */
  | 'newer-version'
  | 'open-failed';

export class DatabaseOpenError extends Error {
  override readonly name = 'DatabaseOpenError';

  constructor(
    readonly code: DatabaseErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
