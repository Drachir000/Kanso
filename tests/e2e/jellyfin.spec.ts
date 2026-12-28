import type { Page } from '@playwright/test';
import {
  FakeJellyfin,
  fakeCover,
  fakeId,
  PASSWORD,
  TOKEN,
  USERNAME,
  type FakeItem,
} from '../fixtures/fake-jellyfin';
import { createReaderCbz, READER_PAGES } from '../fixtures/synthetic-comic';
import { createSyntheticEpub } from '../fixtures/synthetic-epub';
import { allBooks, runSql, waitForPage } from './book-helpers';
import { expectPages, hideControls, PHONE, showControls } from './comic-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/* The whole way from signing in to reading, against a server that only exists in this file. */
test.use({ trace: BOOK_TRACE, viewport: PHONE, hasTouch: true });

/** Nothing listens there. All answers come from the tests. */
const BASE = 'http://127.0.0.1:5999';
const EBOOK = fakeId(1);
const COMIC = fakeId(2);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const onServer = (page: Page) => page.getByRole('list', { name: 'Books on the server' });
const card = (page: Page, title: string) =>
  onServer(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const toast = (page: Page) => page.getByRole('status');
const settings = (page: Page) => page.getByRole('dialog', { name: 'Home' });

interface Connection {
  server: FakeJellyfin;
  /** The server is off, or the phone is somewhere else. */
  setOffline: (isOffline: boolean) => void;
}

async function provideServer(page: Page): Promise<Connection> {
  const server = new FakeJellyfin(BASE);
  const item = (id: string, name: string, path: string, file: Uint8Array): FakeItem => ({
    id,
    name,
    path: `/media/Books/${path}`,
    file,
    libraryId: fakeId(901),
  });
  const book = createSyntheticEpub({ title: 'Lighthouse', chapters: 3, paragraphsPerChapter: 1 });
  server.items = [
    { ...item(EBOOK, 'Lighthouse', 'Lighthouse.epub', book.bytes), cover: fakeCover(1) },
    {
      // The name of the file is wrong, but its content is fine.
      ...item(COMIC, 'Tide', 'Tide.cbr', createReaderCbz({ Title: 'Tide', Manga: 'No' })),
      seriesName: 'Harbour',
      indexNumber: 2,
      cover: fakeCover(2),
    },
    item(fakeId(3), 'Manual', 'Manual.pdf', new Uint8Array(3)),
  ];
  let isOffline = false;
  await page.route(`${BASE}/**`, async (route) => {
    const request = route.request();
    if (isOffline) return route.abort('connectionrefused');
    const answer = server.answer({
      method: request.method(),
      url: request.url(),
      headers: request.headers(),
      body: request.postData() ?? '',
    });
    return route.fulfill({
      status: answer.status,
      contentType: answer.contentType,
      headers: { 'access-control-allow-origin': '*' },
      body: typeof answer.body === 'string' ? answer.body : Buffer.from(answer.body),
    });
  });
  return { server, setOffline: (value) => (isOffline = value) };
}

async function signIn(page: Page, password = PASSWORD): Promise<void> {
  await page.getByLabel('Server address').fill(`${BASE}/web/index.html`);
  await page.getByLabel('Username').fill(USERNAME);
  await page.getByLabel('Password').fill(password);
  await page.getByLabel('Name in Kanso (optional)').fill('Home');
  await button(page, 'Sign in').click();
}

async function connect(page: Page): Promise<Connection> {
  const connection = await provideServer(page);
  await page.goto('/#/jellyfin');
  await signIn(page);
  await expect(onServer(page).getByRole('listitem')).toHaveCount(3);
  return connection;
}

async function download(page: Page, title: string): Promise<void> {
  await button(page, `Download ${title}`).click();
  await expect(button(page, `Open ${title}`)).toBeVisible();
}

/** Browsers write a line about every answer that is no success. */
const expectOnly = (problems: string[], pattern: RegExp) => {
  expect(problems.splice(0).filter((problem) => !pattern.test(problem))).toEqual([]);
};

test('takes a book from the server and tells it when the book is finished', async ({
  page,
  problems,
}) => {
  const { server, setOffline } = await provideServer(page);
  await page.goto('/');
  await button(page, 'Jellyfin').click();
  await signIn(page, 'wrong');
  await expect(page.getByRole('alert')).toHaveText('The username or the password is wrong.');
  expectOnly(problems, /401/);
  await signIn(page);

  const ebook = card(page, 'Lighthouse');
  await expect(ebook).toContainText('EPUB');
  await expect(ebook.locator('img')).toHaveJSProperty('naturalWidth', 49);
  await expect(card(page, 'Tide')).toContainText('Harbour, volume 2');
  await expect(card(page, 'Manual')).toContainText('Kanso can’t open PDF files.');
  await expect(card(page, 'Manual').getByRole('button')).toHaveCount(0);
  await expect(page.getByText('Films')).toHaveCount(0);

  await download(page, 'Lighthouse');
  await expect(toast(page)).toContainText('Added “Lighthouse”.');

  // From here on, nobody needs the server.
  setOffline(true);
  await button(page, 'Open Lighthouse').click();
  await waitForPage(page);
  for (const percent of ['66%', '100%']) {
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('contentinfo')).toContainText(percent);
  }
  await page.goBack();
  // The page only says so because the list may be old.
  await expect(page.getByRole('alert')).toContainText('Couldn’t reach the server.');
  await expect(button(page, 'Open Lighthouse')).toBeVisible();
  expect(server.item(EBOOK).isPlayed).toBeUndefined();

  setOffline(false);
  await button(page, 'Server settings').click();
  await expect(settings(page)).toContainText('Not synced yet.');
  await button(page, 'Sync now').click();
  await expect(settings(page)).toContainText('Everything is up to date.');
  await expect(settings(page)).toContainText('Last synced on');
  expect(server.item(EBOOK).isPlayed).toBe(true);
  await button(page, 'Close').click();
  await expect(card(page, 'Lighthouse')).toContainText('Finished');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expectOnly(problems, /ERR_CONNECTION_REFUSED/);

  // Neither of them may ever be in an address, where servers and proxies write them down.
  for (const secret of [TOKEN, encodeURIComponent(PASSWORD), 'api_key']) {
    expect(server.requests.map(({ url }) => url).join('\n')).not.toContain(secret);
  }
  const stored = JSON.stringify(await runSql(page, 'query', 'SELECT * FROM jellyfin_servers'));
  expect(stored).toContain(TOKEN);
  expect(stored).not.toContain('sword');
});

test('reads a comic, and lets the reader decide what counts as read', async ({ page }) => {
  const { server } = await connect(page);
  await download(page, 'Tide');
  await button(page, 'Open Tide').click();
  await expectPages(page, [0]);
  // The server hears about the last page at once, while the comic is still open.
  const lastPage = READER_PAGES.length - 1;
  await showControls(page);
  await page.getByRole('slider', { name: 'Page' }).fill(String(lastPage));
  await hideControls(page);
  await expectPages(page, [lastPage - 1]);
  expect(server.item(COMIC).isPlayed).toBeUndefined();
  await page.keyboard.press('ArrowRight');
  await expectPages(page, [lastPage]);
  await expect.poll(() => server.item(COMIC).isPlayed).toBe(true);

  await page.goto('/');
  await expect(allBooks(page)).toContainText('Finished');
  const actions = allBooks(page).getByRole('button', { name: 'Actions for Tide' });
  await actions.click();
  await expect(page.getByRole('dialog')).toContainText('Harbour, volume 2');
  await button(page, 'Mark as unread').click();
  await expect(allBooks(page)).not.toContainText('Finished');
  await expect.poll(() => server.item(COMIC).isPlayed).toBe(false);
  await actions.click();
  await button(page, 'Mark as read').click();
  await expect(toast(page)).toContainText('Marked “Tide” as read.');
  await expect(allBooks(page)).toContainText('Finished');
  await expect.poll(() => server.item(COMIC).isPlayed).toBe(true);
});

test('keeps the exact place in step with another device', async ({ page, problems }) => {
  const { server } = await connect(page);
  await button(page, 'Server settings').click();
  const plugin = page.getByRole('switch', { name: 'Bookreader plugin sync' });
  await plugin.check({ force: true });
  await expect(settings(page)).toContainText('This server doesn’t have the plugin.');
  expectOnly(problems, /404/);
  server.hasPlugin = true;
  await button(page, 'Test connection').click();
  await expect(settings(page)).toContainText('Connected. The server has one book library.');
  await expect(settings(page)).not.toContainText('doesn’t have the plugin');
  await button(page, 'Close').click();

  await download(page, 'Tide');
  await button(page, 'Open Tide').click();
  await expectPages(page, [0]);
  await page.keyboard.press('ArrowRight');
  await expectPages(page, [1]);
  await page.goBack();
  await expect.poll(() => server.progress.get(COMIC)?.currentPage).toBe(2);

  server.progress.set(COMIC, {
    percentage: 60,
    isFinished: false,
    currentPage: 7,
    lastReadAt: '2035-01-01T00:00:00Z',
  });
  await button(page, 'Open Tide').click();
  await expectPages(page, [6]);
  await expect(toast(page)).toContainText('Moved to where you stopped on another device.');
  await page.getByRole('button', { name: 'Return to Page 2' }).click();
  await expectPages(page, [1]);
  // The plugin says so if nobody has read a book yet, and browsers write that down.
  expectOnly(problems, /404/);
});

test('finds, cancels, signs in again and says goodbye', async ({ page, problems }) => {
  const { server } = await connect(page);
  await page.getByRole('searchbox', { name: 'Search this library' }).fill('tid');
  await expect(onServer(page).getByRole('listitem')).toHaveCount(1);
  await page.getByRole('searchbox').fill('nothing like that');
  await expect(page.getByText('No books match.')).toBeVisible();
  await button(page, 'Clear').click();
  await expect(onServer(page).getByRole('heading')).toHaveText(['Lighthouse', 'Manual', 'Tide']);
  await page.getByRole('combobox', { name: 'Sort by' }).selectOption('By date added');
  await expect(onServer(page).getByRole('heading')).toHaveText(['Manual', 'Tide', 'Lighthouse']);

  // One that is done must not take the next one with it.
  await download(page, 'Tide');
  // Never answers.
  await page.route(`${BASE}/Items/${EBOOK}/Download`, () => undefined);
  await button(page, 'Download Lighthouse').click();
  await expect(card(page, 'Lighthouse').getByRole('progressbar')).toBeVisible();
  await button(page, 'Cancel download of Lighthouse').click();
  await expect(button(page, 'Download Lighthouse')).toBeEnabled();
  await page.unroute(`${BASE}/Items/${EBOOK}/Download`);
  await download(page, 'Lighthouse');

  server.tokens.clear();
  await page.reload();
  await expect(page.getByRole('alert')).toHaveText('You aren’t signed in to this server any more.');
  await button(page, 'Sign in again').click();
  await expect(page.getByLabel('Username')).toHaveValue('Reader');
  await page.getByLabel('Username').fill(USERNAME);
  await page.getByLabel('Password').fill(PASSWORD);
  await button(page, 'Sign in').click();
  await expect(button(page, 'Open Lighthouse')).toBeVisible();
  expectOnly(problems, /401/);

  await button(page, 'Server settings').click();
  await button(page, 'Disconnect').click();
  await expect(page.getByRole('dialog')).toContainText('stay in your library');
  await button(page, 'Disconnect').click();
  await expect(page.getByLabel('Server address')).toHaveValue('');
  await expect.poll(() => server.tokens.size).toBe(0);
  await button(page, 'Library').click();
  await expect(allBooks(page).getByRole('listitem')).toHaveCount(2);
});
