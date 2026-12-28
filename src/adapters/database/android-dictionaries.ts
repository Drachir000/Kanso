import { Directory, Filesystem } from '@capacitor/filesystem';
import { CapgoCapacitorFastSql, FastSQL, type SQLConnection } from '@capgo/capacitor-fast-sql';
import { appFileLocation } from '@/adapters/filesystem/app-file-location';
import { assertSingleStatement } from '@/core/sql-statement';
import type { DictionaryDbAdapter, SQLValue, StagedDictionary } from './types';

/** Names of databases. The file of `x` is `x.db`, directly in the private files of the app. */
const nameOf = (packId: string) => `dict_${packId}`;
/** Cannot be the name of a pack. */
const STAGED = 'dict-staged';

const fileOf = (name: string) => ({ path: `${name}.db`, directory: Directory.Data });

/**
 * Packs are opened by the SQLite of Android, next to `kanso.db`, which needs SQLCipher. fast-sql does
 * not open files in sub-folders, so they do not lie in the folder of the other app files.
 */
export class AndroidDictionaries implements DictionaryDbAdapter {
  private readonly opened = new Map<string, Promise<SQLConnection>>();

  async stage(appFile: string): Promise<StagedDictionary> {
    await this.deletePack(STAGED);
    await move(appFileLocation(appFile), fileOf(STAGED));
    const discard = () => this.deletePack(STAGED);
    try {
      await this.open(STAGED);
    } catch (error) {
      await discard();
      throw error;
    }
    return {
      query: (statement, params = []) => this.run(STAGED, statement, params),
      commit: async (packId) => {
        await this.close(STAGED);
        await this.deletePack(nameOf(packId));
        await move(fileOf(STAGED), fileOf(nameOf(packId)));
        await discard();
      },
      discard,
    };
  }

  query<T>(packId: string, statement: string, params: SQLValue[] = []): Promise<T[]> {
    return this.run(nameOf(packId), statement, params);
  }

  remove(packId: string): Promise<void> {
    return this.deletePack(nameOf(packId));
  }

  async release(): Promise<void> {
    await Promise.all([...this.opened.keys()].map((name) => this.close(name)));
  }

  private async run<T>(name: string, statement: string, params: SQLValue[]): Promise<T[]> {
    assertSingleStatement(statement);
    const connection = await this.open(name);
    // The caller names the row shape, as in `DatabaseAdapter`.
    return (await connection.query(statement, params)) as T[];
  }

  private open(name: string): Promise<SQLConnection> {
    const known = this.opened.get(name);
    if (known) return known;
    const opening = connect(name);
    this.opened.set(name, opening);
    // The next question may try again.
    opening.catch(() => {
      if (this.opened.get(name) === opening) this.opened.delete(name);
    });
    return opening;
  }

  private async close(name: string): Promise<void> {
    const opening = this.opened.get(name);
    this.opened.delete(name);
    const connection = await opening?.catch(() => null);
    if (connection) await FastSQL.disconnect(name);
  }

  private async deletePack(name: string): Promise<void> {
    await this.close(name);
    await disconnectStale(name);
    const { path, directory } = fileOf(name);
    // Files that were last used with a write-ahead log get two companions when they are opened.
    for (const suffix of ['', '-wal', '-shm']) {
      const file = { path: path + suffix, directory };
      const exists = await Filesystem.stat(file).then(
        () => true,
        () => false,
      );
      if (exists) await Filesystem.deleteFile(file);
    }
  }
}

async function connect(name: string): Promise<SQLConnection> {
  // Android would create a file that does not exist, or complain in a way that says nothing.
  await Filesystem.stat(fileOf(name));
  await disconnectStale(name);
  return FastSQL.connect({ database: name, encrypted: false, readOnly: true });
}

/** After a WebView reload, the native side may still hold a file open. Rejects if not, as usual. */
const disconnectStale = (name: string) =>
  CapgoCapacitorFastSql.disconnect({ database: name }).catch(() => undefined);

interface FileLocation {
  path: string;
  directory: Directory;
}

const move = (from: FileLocation, to: FileLocation) =>
  Filesystem.rename({
    from: from.path,
    directory: from.directory,
    to: to.path,
    toDirectory: to.directory,
  });
