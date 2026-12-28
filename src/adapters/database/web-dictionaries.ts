import type { FileSystemAdapter } from '@/adapters/filesystem/types';
import { toReadOnlyDatabase } from '@/core/dictionary';
import { assertSingleStatement } from '@/core/sql-statement';
import { SqliteWorkerClient } from './sqlite-worker-client';
import type { DictionaryDbAdapter, SQLValue, StagedDictionary } from './types';

/** The part of `SqliteWorkerClient` that is used here, so that tests can replace it. */
export type DictionaryClient = Pick<SqliteWorkerClient, 'isUsable' | 'send' | 'terminate'>;
type PackFiles = Pick<FileSystemAdapter, 'readFileBytes' | 'writeAppFile' | 'deleteAppFile'>;

const pathOf = (packId: string) => `dicts/${packId}.db`;
/** No id of a pack contains this character. */
const STAGED = '#staged';

/**
 * Packs are app files, and are opened from memory. The storage of `kanso.db` is no place for them: it
 * belongs to that database alone. They have a worker of their own, so looking up a word never waits
 * for anything else.
 */
export class WebDictionaries implements DictionaryDbAdapter {
  private client: DictionaryClient | null = null;
  private readonly opened = new Map<string, Promise<unknown>>();

  constructor(
    private readonly files: PackFiles,
    private readonly createClient = (): DictionaryClient =>
      new SqliteWorkerClient('kanso-dictionaries'),
  ) {}

  async stage(appFile: string): Promise<StagedDictionary> {
    const bytes = await this.read(appFile);
    // The worker gets a copy, because the content is written once more in the end.
    await this.open(STAGED, () => Promise.resolve({ bytes, transfer: [] }));
    const discard = async () => {
      await this.close(STAGED);
      await this.files.deleteAppFile(appFile);
    };
    return {
      query: (statement, params = []) => this.run(STAGED, statement, params),
      commit: async (packId) => {
        await this.close(packId);
        await this.files.writeAppFile(pathOf(packId), bytes);
        await discard();
      },
      discard,
    };
  }

  async query<T>(packId: string, statement: string, params: SQLValue[] = []): Promise<T[]> {
    await this.open(packId, async () => {
      const bytes = await this.read(pathOf(packId));
      return { bytes, transfer: [bytes.buffer] };
    });
    return this.run(packId, statement, params);
  }

  async remove(packId: string): Promise<void> {
    await this.close(packId);
    await this.files.deleteAppFile(pathOf(packId));
  }

  release(): Promise<void> {
    this.client?.terminate('The dictionaries were closed');
    this.client = null;
    this.opened.clear();
    return Promise.resolve();
  }

  private async read(appFile: string): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = toReadOnlyDatabase(await this.files.readFileBytes(appFile, 'opfs'));
    if (!bytes) throw new Error('This file is no SQLite database');
    return bytes as Uint8Array<ArrayBuffer>;
  }

  /** Several questions at once open a pack only once. */
  private open(
    name: string,
    load: () => Promise<{ bytes: Uint8Array; transfer: Transferable[] }>,
  ): Promise<unknown> {
    const client = this.requireClient();
    const known = this.opened.get(name);
    if (known) return known;
    const opening = load().then(({ bytes, transfer }) =>
      client.send({ type: 'open-dictionary', name, bytes }, transfer),
    );
    this.opened.set(name, opening);
    // The next question may try again.
    opening.catch(() => {
      if (this.opened.get(name) === opening) this.opened.delete(name);
    });
    return opening;
  }

  private run<T>(name: string, statement: string, params: SQLValue[]): Promise<T[]> {
    assertSingleStatement(statement);
    return this.requireClient().send({ type: 'query-dictionary', name, statement, params });
  }

  private async close(name: string): Promise<void> {
    const opening = this.opened.get(name);
    if (!opening) return;
    this.opened.delete(name);
    // Whoever asked for it has already heard if it could not be opened.
    await opening.catch(() => undefined);
    if (this.client?.isUsable) await this.client.send({ type: 'close-dictionary', name });
  }

  private requireClient(): DictionaryClient {
    if (this.client?.isUsable) return this.client;
    this.opened.clear();
    this.client = this.createClient();
    return this.client;
  }
}
