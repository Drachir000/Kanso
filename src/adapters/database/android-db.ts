import { CapgoCapacitorFastSql, FastSQL, type SQLConnection } from '@capgo/capacitor-fast-sql';
import { GuardedDatabase, type ExecuteResult } from './guarded-database';
import type { SQLValue } from './types';

/**
 * NOT A SECRET, and not a security feature. Android's built-in SQLite has no FTS5, which the
 * schema needs. fast-sql's "encrypted" mode uses SQLCipher, which bundles a SQLite that does,
 * and that mode insists on a key. The app sandbox is what protects the file.
 *
 * The x'<64 hex digits>' form is a raw key, so opening skips the slow key derivation.
 * Changing it makes every existing database unreadable. See docs/DECISIONS.md.
 */
const DATABASE_KEY = "x'efdc3809428e68b1f00fa6f6999a229241b3f46eb2c55319179f736a77328da6'";

/** SQLite on Android, reached through fast-sql's local HTTP server. */
export class AndroidDatabase extends GuardedDatabase {
  private connection: SQLConnection | null = null;

  constructor(private readonly name = 'kanso') {
    super();
  }

  async init(): Promise<void> {
    // After a WebView reload the native side may still hold the old connection, possibly in the
    // middle of a transaction. Closing it rolls that back. Rejects if there is none, as usual.
    await CapgoCapacitorFastSql.disconnect({ database: this.name }).catch(() => undefined);

    // Leave `walMode` and `performancePresets` off: both run row-returning PRAGMAs in a way that
    // SQLCipher rejects, which would make connect() fail. WAL is enabled below instead.
    this.connection = await FastSQL.connect({
      database: this.name,
      encrypted: true,
      encryptionKey: DATABASE_KEY,
    });
    await this.applyConnectionPragmas('wal');
  }

  async close(): Promise<void> {
    if (!this.connection) return;
    this.connection = null;
    await FastSQL.disconnect(this.name);
  }

  protected async runExecute(statement: string, params: SQLValue[]): Promise<ExecuteResult> {
    const { rowsAffected, insertId } = await this.requireConnection().run(statement, params);
    return { changes: rowsAffected, lastInsertRowId: insertId };
  }

  protected runQuery(statement: string, params: SQLValue[]): Promise<Record<string, unknown>[]> {
    return this.requireConnection().query(statement, params);
  }

  // The plugin tracks its own transaction state, so BEGIN and COMMIT must go through its API.
  protected override begin(): Promise<void> {
    return this.requireConnection().beginTransaction();
  }

  protected override commit(): Promise<void> {
    return this.requireConnection().commit();
  }

  protected override rollback(): Promise<void> {
    return this.requireConnection().rollback();
  }

  private requireConnection(): SQLConnection {
    if (!this.connection) throw new Error('The database is not open');
    return this.connection;
  }
}
