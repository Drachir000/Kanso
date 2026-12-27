import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { countRows, insertBook } from '../helpers/fixtures';
import { NodeFileDatabase } from '../helpers/node-file-database';

describe('statements and transactions', () => {
  let db: MemoryDatabase;

  beforeEach(async () => {
    db = new MemoryDatabase();
    await db.init();
    await db.execute('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, data BLOB)');
  });

  afterEach(() => db.close());

  it('rejects several statements in one call without running any', async () => {
    await expect(
      db.execute("INSERT INTO items (name) VALUES ('a'); DELETE FROM items"),
    ).rejects.toThrow(/exactly one SQL statement/);
    await expect(db.query('SELECT 1; SELECT 2')).rejects.toThrow(/exactly one SQL statement/);
    expect(await countRows(db, 'items')).toBe(0);
  });

  it('reports changes and row ids only where they mean something', async () => {
    expect(await db.execute("INSERT INTO items (name) VALUES ('a')")).toEqual({
      changes: 1,
      lastInsertRowId: 1,
    });
    expect(await db.execute("UPDATE items SET name = 'b' WHERE id = 99")).toEqual({ changes: 0 });
    expect(await db.execute("UPDATE items SET name = 'b'")).toEqual({ changes: 1 });
    expect(await db.execute('CREATE TABLE other (id INTEGER)')).toEqual({ changes: 0 });
  });

  it('round-trips text, numbers, null and bytes', async () => {
    const data = new Uint8Array([0, 1, 254, 255]);
    await db.execute('INSERT INTO items (id, name, data) VALUES (?, ?, ?)', [7, '転生', data]);
    await db.execute('INSERT INTO items (id, name, data) VALUES (?, ?, ?)', [8, null, null]);
    expect(await db.query('SELECT * FROM items ORDER BY id')).toEqual([
      { id: 7, name: '転生', data },
      { id: 8, name: null, data: null },
    ]);
  });

  it('returns the value of a committed transaction', async () => {
    const value = await db.transaction(async () => {
      await db.execute("INSERT INTO items (name) VALUES ('a')");
      return 'done';
    });
    expect(value).toBe('done');
    expect(await countRows(db, 'items')).toBe(1);
  });

  it('undoes a failed transaction and runs the next queued one', async () => {
    const failing = db.transaction(async () => {
      await db.execute("INSERT INTO items (name) VALUES ('lost')");
      throw new Error('boom');
    });
    const following = db.transaction(() => db.execute("INSERT INTO items (name) VALUES ('kept')"));

    await expect(failing).rejects.toThrow('boom');
    await following;
    expect(await db.query('SELECT name FROM items')).toEqual([{ name: 'kept' }]);
  });
});

describe('a database file on disk', () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'kanso-db-'));
  });

  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('uses WAL and foreign keys on every open, and keeps its data', async () => {
    const path = join(folder, 'kanso.db');

    for (const expectedBooks of [0, 1]) {
      const db = new NodeFileDatabase(path);
      await db.init();
      expect(await db.query('PRAGMA journal_mode')).toEqual([{ journal_mode: 'wal' }]);
      expect(await db.query('PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }]);

      expect(await runMigrations(db)).toBe(1);
      expect(await countRows(db, 'books')).toBe(expectedBooks);
      if (expectedBooks === 0) await insertBook(db, 'a');
      await db.close();
    }
  });
});
