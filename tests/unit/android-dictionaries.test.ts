import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidDictionaries } from '@/adapters/database/android-dictionaries';

const { plugin, fastSql, filesystem } = vi.hoisted(() => ({
  plugin: { disconnect: vi.fn() },
  fastSql: { connect: vi.fn(), disconnect: vi.fn() },
  filesystem: { stat: vi.fn(), rename: vi.fn(), deleteFile: vi.fn() },
}));
vi.mock('@capgo/capacitor-fast-sql', () => ({ CapgoCapacitorFastSql: plugin, FastSQL: fastSql }));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: filesystem,
  Directory: { Data: 'DATA' },
}));

/** Files in the private folder of the app. */
let files: Set<string>;
/** Everything that happened, in order. */
let log: string[];
let dictionaries: AndroidDictionaries;

beforeEach(() => {
  files = new Set(['kanso.db', 'app-files/incoming/dictionary.db']);
  log = [];
  dictionaries = new AndroidDictionaries();
  const missing = () => Promise.reject(new Error('File does not exist'));
  filesystem.stat.mockImplementation(({ path }: { path: string }) =>
    files.has(path) ? Promise.resolve({}) : missing(),
  );
  filesystem.deleteFile.mockImplementation(({ path }: { path: string }) => {
    log.push(`delete ${path}`);
    return files.delete(path) ? Promise.resolve() : missing();
  });
  filesystem.rename.mockImplementation(({ from, to }: { from: string; to: string }) => {
    log.push(`rename ${from} to ${to}`);
    if (!files.delete(from)) return missing();
    files.add(to);
    return Promise.resolve();
  });
  plugin.disconnect.mockRejectedValue(new Error('is not connected'));
  fastSql.disconnect.mockImplementation((name: string) => {
    log.push(`close ${name}`);
    return Promise.resolve();
  });
  fastSql.connect.mockImplementation(({ database }: { database: string }) => {
    log.push(`open ${database}`);
    const query = (statement: string, params: unknown[]) =>
      Promise.resolve([{ database, statement, params }]);
    return Promise.resolve({ query });
  });
});

const install = async (packId: string) => {
  files.add('app-files/incoming/dictionary.db');
  const staged = await dictionaries.stage('incoming/dictionary.db');
  await staged.query('SELECT 1');
  await staged.commit(packId);
};

describe('dictionaries on Android', () => {
  it('are opened without encryption, and never written to', async () => {
    await install('jmdict-en');
    expect(await dictionaries.query('jmdict-en', 'SELECT ?', ['x'])).toEqual([
      { database: 'dict_jmdict-en', statement: 'SELECT ?', params: ['x'] },
    ]);
    await dictionaries.query('jmdict-en', 'SELECT 2');
    expect(fastSql.connect).toHaveBeenCalledTimes(2);
    expect(fastSql.connect).toHaveBeenLastCalledWith({
      database: 'dict_jmdict-en',
      encrypted: false,
      readOnly: true,
    });
    expect(files).toEqual(new Set(['kanso.db', 'dict_jmdict-en.db']));
    await expect(dictionaries.query('jmdict-en', 'SELECT 1; SELECT 2')).rejects.toThrow();
  });

  it('are closed before their file is replaced', async () => {
    await install('a');
    await dictionaries.query('a', 'SELECT 1');
    files.add('dict_a.db-wal');
    log = [];
    await install('a');
    expect(log).toEqual([
      'rename app-files/incoming/dictionary.db to dict-staged.db',
      'open dict-staged',
      'close dict-staged',
      'close dict_a',
      'delete dict_a.db',
      'delete dict_a.db-wal',
      'rename dict-staged.db to dict_a.db',
    ]);
    // Something may still hold the old file after the WebView was reloaded.
    expect(plugin.disconnect).toHaveBeenCalledWith({ database: 'dict_a' });
  });

  it('leave nothing behind when they are discarded or removed', async () => {
    const staged = await dictionaries.stage('incoming/dictionary.db');
    await staged.discard();
    expect(files).toEqual(new Set(['kanso.db']));
    await install('a');
    await dictionaries.query('a', 'SELECT 1');
    await dictionaries.remove('a');
    await dictionaries.remove('a');
    expect(files).toEqual(new Set(['kanso.db']));
  });

  it('do not create a missing file, and can be asked again', async () => {
    await expect(dictionaries.query('a', 'SELECT 1')).rejects.toThrow('File does not exist');
    expect(fastSql.connect).not.toHaveBeenCalled();
    files.add('dict_a.db');
    expect(await dictionaries.query('a', 'SELECT 1')).toHaveLength(1);
  });

  it('are discarded if they cannot be opened', async () => {
    fastSql.connect.mockRejectedValue(new Error('file is not a database'));
    await expect(dictionaries.stage('incoming/dictionary.db')).rejects.toThrow('not a database');
    expect(files).toEqual(new Set(['kanso.db']));
  });

  it('are all closed at once', async () => {
    files.add('dict_a.db').add('dict_b.db');
    await Promise.all(['a', 'b'].map((id) => dictionaries.query(id, 'SELECT 1')));
    await dictionaries.release();
    expect(log.slice(2).sort()).toEqual(['close dict_a', 'close dict_b']);
    await dictionaries.query('a', 'SELECT 1');
    expect(fastSql.connect).toHaveBeenCalledTimes(3);
  });
});
