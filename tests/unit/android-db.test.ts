import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidDatabase } from '@/adapters/database/android-db';

const { plugin, fastSql, connection } = vi.hoisted(() => ({
  plugin: { disconnect: vi.fn() },
  fastSql: { connect: vi.fn(), disconnect: vi.fn() },
  connection: {
    run: vi.fn(),
    query: vi.fn(),
    beginTransaction: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
  },
}));

vi.mock('@capgo/capacitor-fast-sql', () => ({ CapgoCapacitorFastSql: plugin, FastSQL: fastSql }));

let journalMode: string;

beforeEach(() => {
  journalMode = 'wal';
  plugin.disconnect.mockRejectedValue(new Error("Database 'kanso' is not connected"));
  fastSql.connect.mockResolvedValue(connection);
  fastSql.disconnect.mockResolvedValue(undefined);
  connection.run.mockResolvedValue({ rowsAffected: 1, insertId: 5 });
  connection.beginTransaction.mockResolvedValue(undefined);
  connection.commit.mockResolvedValue(undefined);
  connection.rollback.mockResolvedValue(undefined);
  connection.query.mockImplementation((statement: string) => {
    if (statement.startsWith('PRAGMA journal_mode')) return [{ journal_mode: journalMode }];
    if (statement === 'PRAGMA foreign_keys') return [{ foreign_keys: 1 }];
    return [];
  });
});

describe('AndroidDatabase', () => {
  it('opens through SQLCipher and avoids the options that break it', async () => {
    await new AndroidDatabase().init();

    expect(fastSql.connect).toHaveBeenCalledWith({
      database: 'kanso',
      encrypted: true,
      encryptionKey: expect.stringMatching(/^x'[0-9a-f]{64}'$/) as string,
    });
    expect(connection.query.mock.calls.map(([statement]) => statement as string)).toEqual([
      'PRAGMA journal_mode = WAL',
      'PRAGMA foreign_keys = ON',
      'PRAGMA foreign_keys',
    ]);
  });

  it('fails to open when WAL was not applied', async () => {
    journalMode = 'delete';
    await expect(new AndroidDatabase().init()).rejects.toThrow(/journal mode/);
  });

  it('uses the plugin API for transactions', async () => {
    const db = new AndroidDatabase();
    await db.init();

    await db.transaction(() => db.execute('DELETE FROM books'));
    expect(connection.beginTransaction).toHaveBeenCalledTimes(1);
    expect(connection.commit).toHaveBeenCalledTimes(1);

    await expect(db.transaction(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.run.mock.calls.map(([statement]) => statement as string)).toEqual([
      'DELETE FROM books',
    ]);
  });

  it('maps results and rejects several statements before they reach the plugin', async () => {
    const db = new AndroidDatabase();
    await db.init();
    expect(await db.execute('INSERT INTO shelves VALUES (?)', ['x'])).toEqual({
      changes: 1,
      lastInsertRowId: 5,
    });

    connection.run.mockClear();
    await expect(db.execute('DELETE FROM books; DELETE FROM series')).rejects.toThrow(
      /exactly one SQL statement/,
    );
    expect(connection.run).not.toHaveBeenCalled();
  });

  it('cannot be used before init', async () => {
    await expect(new AndroidDatabase().query('SELECT 1')).rejects.toThrow(/not open/);
  });
});
