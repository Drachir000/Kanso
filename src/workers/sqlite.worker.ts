/**
 * Owns the web database. SQLite's OPFS storage only works inside a dedicated worker,
 * which also keeps queries off the UI thread.
 *
 * Dictionary packs use a second instance of this worker. They stay in memory while they are open, and
 * ending the worker is the only way to give that back.
 */
import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type {
  SqliteOpenResult,
  SqliteRequest,
  SqliteResponse,
} from '@/adapters/database/sqlite-messages';
import { loadSqlite, openReadOnly, SqliteWasmEngine } from '@/adapters/database/sqlite-wasm-engine';
import { DatabaseOpenError } from '@/adapters/database/types';

const DATABASE_LOCK = 'kanso-database';
/** Long enough for a reloading page to let go of the lock, short enough to not look frozen. */
const LOCK_TIMEOUT_MS = 3000;
/** The SAH pool manages every file in this OPFS folder, so nothing else may live there. */
const POOL_DIRECTORY = '/kanso-database';

let engine: SqliteWasmEngine | null = null;
let releaseLock: (() => void) | null = null;
const dictionaries = new Map<string, SqliteWasmEngine>();

/** Holds a lock for as long as this worker lives, so two tabs never share the files. */
function acquireDatabaseLock(): Promise<() => void> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(
        DATABASE_LOCK,
        { signal: AbortSignal.timeout(LOCK_TIMEOUT_MS) },
        () => new Promise<void>((release) => resolve(release)),
      )
      .catch((error: unknown) => {
        const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
        reject(
          timedOut
            ? new DatabaseOpenError('in-use', 'The database is open in another tab')
            : new DatabaseOpenError('open-failed', String(error), { cause: error }),
        );
      });
  });
}

/** False in e.g. Firefox private windows, where the browser offers no file storage. */
async function hasPersistentStorage(): Promise<boolean> {
  if (typeof FileSystemFileHandle === 'undefined') return false;
  if (!('createSyncAccessHandle' in FileSystemFileHandle.prototype)) return false;
  try {
    await navigator.storage.getDirectory();
    return true;
  } catch {
    return false;
  }
}

async function openPersistent(sqlite: Sqlite3Static, name: string): Promise<Database> {
  const pool = await sqlite.installOpfsSAHPoolVfs({
    directory: POOL_DIRECTORY,
    // Without this, a failed start would DELETE the stored database.
    preserveOnInitFailure: true,
  });
  const db = new pool.OpfsSAHPoolDb(`/${name}.db`);
  // WASM builds have no shared memory, so WAL requires exclusive locking. Must run first.
  db.exec('PRAGMA locking_mode = EXCLUSIVE');
  return db;
}

async function open(name: string): Promise<SqliteOpenResult> {
  if (!(await hasPersistentStorage())) {
    const sqlite = await loadSqlite();
    engine = new SqliteWasmEngine(sqlite, new sqlite.oo1.DB(':memory:'));
    return { persistence: 'memory' };
  }

  releaseLock = await acquireDatabaseLock();
  const sqlite = await loadSqlite();
  engine = new SqliteWasmEngine(sqlite, await openPersistent(sqlite, name));
  return { persistence: 'persistent' };
}

function requireEngine(): SqliteWasmEngine {
  if (!engine) throw new Error('The database is not open');
  return engine;
}

function closeDictionary(name: string): void {
  dictionaries.get(name)?.close();
  dictionaries.delete(name);
}

async function handle(request: SqliteRequest): Promise<unknown> {
  switch (request.type) {
    case 'open':
      return open(request.name);
    case 'execute':
      return requireEngine().execute(request.statement, request.params);
    case 'query':
      return requireEngine().query(request.statement, request.params);
    case 'close':
      engine?.close();
      engine = null;
      releaseLock?.();
      releaseLock = null;
      return undefined;
    case 'open-dictionary': {
      const sqlite = await loadSqlite();
      closeDictionary(request.name);
      dictionaries.set(request.name, openReadOnly(sqlite, request.bytes));
      return undefined;
    }
    case 'query-dictionary': {
      const dictionary = dictionaries.get(request.name);
      if (!dictionary) throw new Error('The dictionary is not open');
      return dictionary.query(request.statement, request.params);
    }
    case 'close-dictionary':
      closeDictionary(request.name);
      return undefined;
  }
}

function describeError(error: unknown): Extract<SqliteResponse, { ok: false }>['error'] {
  const message = error instanceof Error ? error.message : String(error);
  return error instanceof DatabaseOpenError ? { message, code: error.code } : { message };
}

self.addEventListener('message', (event: MessageEvent<SqliteRequest>) => {
  const { id } = event.data;
  const reply = (response: SqliteResponse) => self.postMessage(response);
  handle(event.data).then(
    (value) => reply({ id, ok: true, value }),
    (error: unknown) => reply({ id, ok: false, error: describeError(error) }),
  );
});
