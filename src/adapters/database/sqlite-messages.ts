import type { DatabaseErrorCode, DatabasePersistence, SQLValue } from './types';

/** Message contract between `sqlite-worker-client.ts` and `sqlite.worker.ts`. */
export type SqliteCommand =
  | { type: 'open'; name: string }
  | { type: 'execute'; statement: string; params: SQLValue[] }
  | { type: 'query'; statement: string; params: SQLValue[] }
  | { type: 'close' }
  /** Dictionary packs are opened from memory, read-only, and by name. */
  | { type: 'open-dictionary'; name: string; bytes: Uint8Array }
  | { type: 'query-dictionary'; name: string; statement: string; params: SQLValue[] }
  | { type: 'close-dictionary'; name: string };

export type SqliteRequest = SqliteCommand & { id: number };

export type SqliteResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: { message: string; code?: DatabaseErrorCode } };

export interface SqliteOpenResult {
  persistence: DatabasePersistence;
}
