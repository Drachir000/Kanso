import type { DatabaseErrorCode, DatabasePersistence, SQLValue } from './types';

/** Message contract between `web-db.ts` and `sqlite.worker.ts`. */
export type SqliteCommand =
  | { type: 'open'; name: string }
  | { type: 'execute'; statement: string; params: SQLValue[] }
  | { type: 'query'; statement: string; params: SQLValue[] }
  | { type: 'close' };

export type SqliteRequest = SqliteCommand & { id: number };

export type SqliteResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: { message: string; code?: DatabaseErrorCode } };

export interface SqliteOpenResult {
  persistence: DatabasePersistence;
}
