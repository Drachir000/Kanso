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

export type DictionaryQuery = <T = Record<string, unknown>>(
  statement: string,
  params?: SQLValue[],
) => Promise<T[]>;

/** A new pack that can be looked at before it replaces anything. Has to end in one of two ways. */
export interface StagedDictionary {
  query: DictionaryQuery;
  /** Installs it under this id, instead of an older version. */
  commit(packId: string): Promise<void>;
  discard(): Promise<void>;
}

/**
 * Dictionary packs: SQLite files of their own, which are only ever read. Contract from SPEC.md §4.
 * Ids have to be safe in file names, see `packIdFrom()`.
 */
export interface DictionaryDbAdapter {
  /**
   * Takes over a file that was written with the `FileSystemAdapter`. Only one at a time. Rejects if
   * it is no database. A damaged one may only be noticed by a query.
   */
  stage(appFile: string): Promise<StagedDictionary>;
  /** Runs exactly ONE SQL statement. Opens the pack on first use. */
  query<T = Record<string, unknown>>(
    packId: string,
    statement: string,
    params?: SQLValue[],
  ): Promise<T[]>;
  /** Closes the pack before its file is deleted. Succeeds if it is already gone. */
  remove(packId: string): Promise<void>;
  /** Closes all packs and frees their memory. The next query opens them again. */
  release(): Promise<void>;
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
