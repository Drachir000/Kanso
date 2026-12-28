import type { Page } from '@playwright/test';
import type * as Adapters from '../../src/adapters';
import { expect, test } from './fixtures';

/*
 * These tests run against the dev server, where the page can import the same adapter module
 * instance that the app is using.
 */
const ADAPTERS_MODULE = '/src/adapters/index.ts';

async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
}

/**
 * Reloads like the buttons of the app do, and returns as soon as the new document exists.
 *
 * `page.reload()` cannot be repeated that fast. The browser reports a new document shortly before
 * it accepts commands for it, and refuses a reload in between: "Not attached to an active page".
 */
async function reloadFromPage(page: Page): Promise<void> {
  await Promise.all([
    page.waitForEvent('framenavigated'),
    page.evaluate(() => {
      window.location.reload();
    }),
  ]);
}

test('runs SQLite on persistent storage with WAL, foreign keys and full-text search', async ({
  page,
}) => {
  await openApp(page);

  const result = await page.evaluate(async (modulePath) => {
    const { getAdapters } = (await import(modulePath)) as typeof Adapters;
    const { database: db, persistence } = getAdapters();

    await db.execute(
      `INSERT INTO books (id, file_hash, file_path, storage_kind, format, title, sort_title, added_at)
       VALUES ('b', 'h', 'p', 'opfs', 'epub', 't', 't', 1)`,
    );
    await db.execute("INSERT INTO progress (book_id, updated_at) VALUES ('b', 1)");
    for (const text of ['A slime named Rimuru', '転生したらスライムだった件']) {
      const { lastInsertRowId } = await db.execute(
        `INSERT INTO book_chunks (book_id, chapter_index, paragraph_index, char_offset, text_content)
         VALUES ('b', 0, 0, 0, ?)`,
        [text],
      );
      await db.execute('INSERT INTO book_text_fts (rowid, text_content) VALUES (?, ?)', [
        lastInsertRowId ?? -1,
        text,
      ]);
    }
    const search = (term: string) =>
      db.query('SELECT text_content FROM book_text_fts WHERE book_text_fts MATCH ?', [`"${term}"`]);
    const found = { english: await search('Rimuru'), japanese: await search('転生したら') };

    await db.execute("DELETE FROM books WHERE id = 'b'");
    return {
      persistence,
      journal: await db.query('PRAGMA journal_mode'),
      foreignKeys: await db.query('PRAGMA foreign_keys'),
      versions: await db.query('SELECT version FROM schema_migrations'),
      found,
      progressAfterDelete: await db.query('SELECT * FROM progress'),
    };
  }, ADAPTERS_MODULE);

  expect(result).toEqual({
    persistence: 'persistent',
    journal: [{ journal_mode: 'wal' }],
    foreignKeys: [{ foreign_keys: 1 }],
    versions: [{ version: 1 }],
    found: {
      english: [{ text_content: 'A slime named Rimuru' }],
      japanese: [{ text_content: '転生したらスライムだった件' }],
    },
    progressAfterDelete: [],
  });
});

test('stores app files across reloads', async ({ page }) => {
  await openApp(page);
  const path = await page.evaluate(async (modulePath) => {
    const { getAdapters } = (await import(modulePath)) as typeof Adapters;
    return getAdapters().fileSystem.writeAppFile('covers/本.bin', new Uint8Array([0, 1, 254, 255]));
  }, ADAPTERS_MODULE);
  expect(path).toBe('covers/本.bin');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  const result = await page.evaluate(
    async ([modulePath, storedPath]) => {
      const { getAdapters } = (await import(modulePath)) as typeof Adapters;
      const files = getAdapters().fileSystem;
      const bytes = Array.from(await files.readFileBytes(storedPath, 'opfs'));
      await files.deleteAppFile(storedPath);
      await files.deleteAppFile(storedPath);
      const afterDelete = await files.readFileBytes(storedPath, 'opfs').then(
        () => 'still there',
        () => 'gone',
      );
      return { bytes, afterDelete };
    },
    [ADAPTERS_MODULE, path] as const,
  );
  expect(result).toEqual({ bytes: [0, 1, 254, 255], afterDelete: 'gone' });
});

test('reopens reliably when reloaded in quick succession', async ({ page }) => {
  await openApp(page);
  for (let i = 0; i < 5; i += 1) await reloadFromPage(page);
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
});

test('explains when another tab has the library open, and recovers', async ({ page, context }) => {
  await openApp(page);

  const second = await context.newPage();
  await second.goto('/');
  // The app waits 3 seconds for the other tab before it says so. On a busy computer, starting up
  // takes most of the 2 seconds that the usual limit would leave.
  await expect(second.getByText('Kanso is open in another tab')).toBeVisible({ timeout: 15_000 });

  await page.close();
  await second.getByRole('button', { name: 'Try again' }).click();
  await expect(second.getByRole('heading', { name: 'Library' })).toBeVisible();
});

test('warns when the browser cannot store data', async ({ page }) => {
  // Stands in for private windows, where browsers block file storage.
  await page.route('**/sqlite.worker.ts*', async (route) => {
    const response = await route.fetch();
    const script = `delete FileSystemFileHandle.prototype.createSyncAccessHandle;
${await response.text()}`;
    await route.fulfill({ response, body: script });
  });

  await openApp(page);
  await expect(page.getByText('This browser window can’t save data')).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Not saved in this window')).toBeVisible();
});
