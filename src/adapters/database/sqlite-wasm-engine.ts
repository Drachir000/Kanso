import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { ExecuteResult } from './guarded-database';
import type { SQLValue } from './types';

/**
 * sqlite-wasm would otherwise probe for VFSes that need COOP/COEP headers and log warnings.
 * Kanso only uses the SAH pool VFS and in-memory databases.
 */
const SQLITE_CONFIG = { disable: { vfs: { opfs: true, 'opfs-wl': true, kvvfs: true } } };

export async function loadSqlite(): Promise<Sqlite3Static> {
  Object.assign(globalThis, { sqlite3ApiConfig: SQLITE_CONFIG });
  const { default: initSqlite } = await import('@sqlite.org/sqlite-wasm');
  return initSqlite();
}

/** Thin synchronous wrapper around one sqlite-wasm connection. */
export class SqliteWasmEngine {
  constructor(
    private readonly sqlite: Sqlite3Static,
    private readonly db: Database,
  ) {}

  execute(statement: string, params: SQLValue[]): ExecuteResult {
    this.db.exec({ sql: statement, bind: bindable(params) });
    return {
      changes: this.db.changes(),
      lastInsertRowId: Number(this.sqlite.capi.sqlite3_last_insert_rowid(this.db)),
    };
  }

  query(statement: string, params: SQLValue[]): Record<string, unknown>[] {
    return this.db.selectObjects(statement, bindable(params));
  }

  close(): void {
    this.db.close();
  }
}

/** sqlite-wasm rejects an empty array for statements without placeholders. */
function bindable(params: SQLValue[]): SQLValue[] | undefined {
  return params.length > 0 ? params : undefined;
}
