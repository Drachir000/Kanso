import type { PackMeta } from '@/core/dict-pack';
import type { CatalogPack } from '@/core/dictionary-catalog';

/** Message contract between `dict-builder-client.ts` and `dict-builder.worker.ts`. */

/** One worker builds one pack. */
export interface BuildRequest {
  format: CatalogPack['format'];
  /** The way they were downloaded, in the order of the catalog. */
  files: Uint8Array[];
  /** What is empty in here is taken from the files. */
  meta: PackMeta;
}

export interface BuildProgress {
  phase: 'unpacking' | 'compiling' | 'saving';
  /** 0..1, or null if nobody knows. */
  fraction: number | null;
}

export type BuildResponse =
  | ({ type: 'progress' } & BuildProgress)
  /** A SQLite file. */
  | { type: 'done'; bytes: Uint8Array }
  | { type: 'failed'; message: string };
