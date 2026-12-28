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

/** Opens the content of a database file from memory. Nothing can be written to it. */
export function openReadOnly(sqlite: Sqlite3Static, bytes: Uint8Array): SqliteWasmEngine {
  const { capi, wasm, oo1 } = sqlite;
  const db = new oo1.DB(':memory:');
  try {
    // SQLite frees this memory together with the connection, also if opening fails.
    const data = wasm.allocFromTypedArray(bytes);
    const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_READONLY;
    const { length } = bytes;
    db.checkRc(capi.sqlite3_deserialize(db, 'main', data, length, length, flags));
    return new SqliteWasmEngine(sqlite, db);
  } catch (error) {
    db.close();
    throw error;
  }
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
