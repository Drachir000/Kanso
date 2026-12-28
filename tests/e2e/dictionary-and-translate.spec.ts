import { readFile } from 'node:fs/promises';
import type { Page, Route } from '@playwright/test';
import { buildEnglishPack, buildJapanesePack } from '../fixtures/synthetic-dictionary';
import { KANJI_BOOK } from '../fixtures/synthetic-epub';
import { allBooks, chapterFrames, epubFile, importBooks, runSql } from './book-helpers';
import { PHONE } from './comic-helpers';
import { BOOK_TRACE, expect, test } from './fixtures';

/*
 * What words and passages mean, and keeping them. Also runs on the production bundle, since the
 * dictionaries have a worker of their own, and since that server also has to reach DeepL.
 */
test.use({ trace: BOOK_TRACE, viewport: PHONE, hasTouch: true });

const INFLECTED = '食べられなかった';
const KEY = 'secret-key-1234:fx';
/** Nothing listens there. All answers come from the tests. */
const SERVER = 'http://127.0.0.1:5999';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const selectionMenu = (page: Page) => page.getByRole('toolbar', { name: 'Selected text' });
const hint = (page: Page) => page.getByRole('dialog', { name: 'Reading' });
const dictionary = (page: Page) => page.getByRole('dialog', { name: 'Dictionary' });
const translation = (page: Page) => page.getByRole('dialog', { name: 'Translation' });
const vocabulary = (page: Page) => page.getByRole('dialog', { name: 'Saved words' });
const dictionaries = (page: Page) => page.getByRole('region', { name: 'Dictionaries' });
const services = (page: Page) => page.getByRole('region', { name: 'Translation' });
const toast = (page: Page) => page.getByRole('status');
const percent = (page: Page) => page.getByRole('contentinfo').textContent();

const packFile = (name: string, bytes: Uint8Array) => ({
  name,
  mimeType: 'application/octet-stream',
  buffer: Buffer.from(bytes),
});

async function openSettings(page: Page): Promise<void> {
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
}

async function importPack(page: Page, file: ReturnType<typeof packFile>): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Import dictionary (.db)').click();
  await (await chooser).setFiles(file);
}

async function addJapanesePack(page: Page): Promise<void> {
  await openSettings(page);
  await importPack(page, packFile('dict_jmdict-test.db', await buildJapanesePack()));
  await expect(dictionaries(page).getByRole('article', { name: 'Japanese Test' })).toBeVisible();
}

async function openBook(page: Page): Promise<void> {
  await page.goto('/#/');
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await importBooks(page, epubFile('kanji.epub', KANJI_BOOK));
  await openAgain(page);
}

async function openAgain(page: Page): Promise<void> {
  await allBooks(page).getByRole('button', { name: KANJI_BOOK.title }).first().click();
  await waitForBook(page);
}

async function waitForBook(page: Page): Promise<void> {
  await expect(page.getByRole('contentinfo')).toHaveText(/%/);
  // The first page is in its final place once the fonts are there.
  await page.waitForTimeout(300);
}

/** Selects text like a reader would, and chooses what to do with it. */
async function select(page: Page, text: string, action: string): Promise<void> {
  for (const chapter of chapterFrames(page)) {
    await chapter.evaluate((wanted) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text) {
        const start = node.data.indexOf(wanted);
        if (start < 0) continue;
        getSelection()?.setBaseAndExtent(node, start, node, start + wanted.length);
        return;
      }
    }, text);
  }
  await selectionMenu(page).getByRole('button', { name: action, exact: true }).click();
}

/** Every kind of storage, to find out where something ended up. */
const settingsInDatabase = async (page: Page) =>
  JSON.stringify(await runSql(page, 'query', 'SELECT key, value_json FROM app_settings'));

test('looks up an inflected word in a dictionary that was imported', async ({ page }) => {
  await addJapanesePack(page);
  await expect(toast(page)).toContainText('Added “Japanese Test”.');
  await expect(dictionaries(page).getByRole('article')).toContainText('17 words · 5 kanji');
  await openBook(page);
  const start = await percent(page);

  await select(page, INFLECTED, 'Dictionary');
  await expect(dictionary(page)).toContainText(`${INFLECTED} → 食べる`);
  const entry = dictionary(page).getByRole('article', { name: '食べる' });
  await expect(entry.getByRole('heading')).toHaveText('食べるたべる');
  await expect(entry).toContainText('Ichidan verb, transitive verb');
  await expect(entry.getByRole('listitem')).toHaveText([
    'to eat',
    'to live on (e.g. a salary); to live off',
  ]);
  const kanji = dictionary(page).getByRole('region', { name: 'Kanji' });
  await expect(kanji).toContainText('eat, food');
  for (const fact of ['ショク、ジキ', 'く.う、た.べる', 'Strokes9', 'Grade 2', 'Level 4']) {
    await expect(kanji).toContainText(fact);
  }

  // Another word, without leaving the sheet.
  await page.getByRole('searchbox', { name: 'Look up a word' }).fill('転生');
  await expect(dictionary(page).getByRole('article', { name: '転生' })).toHaveCount(2);
  await expect(dictionary(page)).not.toContainText(INFLECTED);
  const [first, second] = [kanji.getByRole('group').nth(0), kanji.getByRole('group').nth(1)];
  await expect(first.getByText('テン')).toBeHidden();
  await first.getByText('revolve').click();
  await expect(first.getByText('テン')).toBeVisible();
  await expect(second).toContainText('life');
  await page.getByRole('searchbox').fill('魔法');
  await expect(dictionary(page)).toContainText('No entry for “魔法”.');

  // Back closes the sheet, and the book is where it was.
  await page.goBack();
  await expect(dictionary(page)).toHaveCount(0);
  expect(await percent(page)).toBe(start);
});

test('leads from a reading to the definition', async ({ page }) => {
  await addJapanesePack(page);
  await openBook(page);
  await select(page, '行', 'Hint');
  await expect(hint(page)).toHaveText('いく');
  await hint(page).getByRole('button', { name: 'Dictionary' }).click();
  await expect(hint(page)).toHaveCount(0);
  // The whole word, although only its kanji was selected.
  await expect(dictionary(page).getByRole('article').first()).toContainText('to go');
  await expect(page.getByRole('searchbox')).toHaveValue('行く');
});

test('keeps words with their sentence, and exports them for Anki', async ({ page }) => {
  await addJapanesePack(page);
  await openBook(page);
  await select(page, INFLECTED, 'Dictionary');
  await button(page, 'Save word').click();
  await expect(button(page, 'Saved')).toBeVisible();
  // A second tap takes it back, and a third one saves it again.
  await button(page, 'Saved').click();
  await expect(button(page, 'Save word')).toBeVisible();
  await button(page, 'Save word').click();
  await expect(button(page, 'Saved')).toBeVisible();

  await page.reload();
  await waitForBook(page);
  // Nobody knows any more what was looked up, but the sheet is still useful.
  await expect(dictionary(page)).toContainText('Type a word to look it up.');
  await dictionary(page).getByRole('button', { name: 'Saved words' }).click();
  const word = vocabulary(page).getByRole('article', { name: '食べる' });
  await expect(word).toHaveCount(1);
  for (const text of ['たべる', 'to eat', `${INFLECTED}。`, KANJI_BOOK.title]) {
    await expect(word).toContainText(text);
  }

  // The same list from the library.
  await page.goto('/#/');
  await page.reload();
  await button(page, 'Saved words').click();
  await expect(word).toHaveCount(1);
  // Otherwise the keyboard of a phone would cover them.
  await expect(page.getByRole('heading', { name: 'Saved words' })).toBeFocused();
  const downloading = page.waitForEvent('download');
  await button(page, 'Export Anki (.tsv)').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^Kanso vocabulary .*\.tsv$/);
  const lines = (await readFile(await download.path(), 'utf8')).split('\n');
  expect(lines).toEqual([
    '#separator:tab',
    '#html:false',
    '#columns:Word\tReading\tMeaning\tContext Sentence\tBook',
    `食べる\tたべる\tto eat\t${INFLECTED}。\t${KANJI_BOOK.title}`,
    '',
  ]);

  const search = page.getByRole('searchbox', { name: 'Search saved words' });
  await search.fill('nothing like it');
  await expect(word).toHaveCount(0);
  await search.fill('タベル');
  await expect(word).toHaveCount(1);
  await word.getByRole('button', { name: 'Delete word' }).click();
  await expect(vocabulary(page)).toContainText('No saved words yet.');
  await vocabulary(page).getByRole('button', { name: 'Undo' }).click();
  await expect(word).toContainText(`${INFLECTED}。`);
});

test('says how to get a dictionary, and answers once it is there', async ({ page }) => {
  await openBook(page);
  await select(page, INFLECTED, 'Dictionary');
  await expect(dictionary(page)).toContainText('No dictionary installed');
  await button(page, 'Dictionary settings').click();
  await expect(page.getByRole('heading', { name: 'Dictionaries' })).toBeFocused();
  await importPack(page, packFile('dict_jmdict-test.db', await buildJapanesePack()));
  await expect(dictionaries(page).getByRole('article')).toBeVisible();

  await page.goBack();
  await waitForBook(page);
  await expect(dictionary(page).getByRole('article', { name: '食べる' })).toBeVisible();
});

test('manages several dictionaries', async ({ page }) => {
  await addJapanesePack(page);
  await importPack(page, packFile('holiday.db', new TextEncoder().encode('Not a database')));
  await expect(toast(page)).toContainText('“holiday.db” isn’t a dictionary that Kanso can use.');

  // From an address, which nothing but this tap may use.
  const requests: string[] = [];
  const english = Buffer.from(await buildEnglishPack());
  await page.route(`${SERVER}/**`, (route) => {
    requests.push(route.request().url());
    return route.request().url().endsWith('/dict_en-test.db')
      ? route.fulfill({ body: english, headers: { 'access-control-allow-origin': '*' } })
      : route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.reload();
  const address = page.getByRole('textbox', { name: 'Download from an address' });
  await address.fill(`${SERVER}/dict_en-test.db`);
  await button(page, 'Download').click();
  const rows = dictionaries(page).getByRole('article');
  await expect(rows).toHaveCount(2);
  await expect(address).toHaveValue('');
  expect(requests).toEqual([`${SERVER}/dict_en-test.db`]);

  await rows.nth(0).getByText('Japanese Test').click();
  await expect(rows.nth(0).getByRole('switch')).not.toBeChecked();
  await openBook(page);
  await select(page, INFLECTED, 'Dictionary');
  await expect(dictionary(page)).toContainText('No entry for');
  await page.getByRole('searchbox').fill('Harbour');
  await expect(dictionary(page).getByRole('article')).toContainText('ships are safe');

  await openSettings(page);
  await page.reload();
  await expect(rows.nth(0).getByRole('switch')).not.toBeChecked();
  await button(page, 'Delete Japanese Test').click();
  await expect(rows).toHaveCount(1);
  await expect(toast(page)).toContainText('Deleted “Japanese Test”.');
  await rows.nth(0).getByText('English Test').click();
  await openBookAgain(page);
  await select(page, INFLECTED, 'Dictionary');
  await expect(dictionary(page)).toContainText('All dictionaries are turned off');
});

async function openBookAgain(page: Page): Promise<void> {
  await page.goto('/#/');
  await openAgain(page);
}

test('translates a passage with the server of the reader', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const bodies: unknown[] = [];
  await page.route(`${SERVER}/translate`, (route: Route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        translatedText: 'I could not eat.',
        detectedLanguage: { confidence: 90, language: 'ja' },
      },
      headers: { 'access-control-allow-origin': '*' },
    });
  });
  await openSettings(page);
  // Only Android has other apps for that.
  await expect(services(page).getByText('Translate with')).toHaveCount(0);
  await services(page).getByText('LibreTranslate', { exact: true }).click();
  await expect(button(page, 'Test connection')).toBeDisabled();
  const address = page.getByRole('textbox', { name: 'Server address' });
  await address.fill('http://192.168.1.20:5000');
  await expect(services(page)).toContainText('This address isn’t encrypted.');
  await address.fill(`${SERVER}/`);
  await expect(services(page)).not.toContainText('This address isn’t encrypted.');
  await button(page, 'Test connection').click();
  await expect(services(page)).toContainText('LibreTranslate works: “I could not eat.”');
  await expect.poll(() => settingsInDatabase(page)).toContain('5999');

  await openBook(page);
  const start = await percent(page);
  await select(page, `${INFLECTED}。`, 'Translate');
  await expect(translation(page)).toContainText('I could not eat.');
  await expect(translation(page)).toContainText('Japanese → English · LibreTranslate');
  await expect(translation(page).getByRole('region', { name: 'Original' })).toContainText(
    `${INFLECTED}。`,
  );
  await button(page, 'Copy translation').click();
  await expect(translation(page)).toContainText('Copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('I could not eat.');
  await button(page, 'Close').click();
  await expect(translation(page)).toHaveCount(0);
  expect(await percent(page)).toBe(start);
  expect(bodies).toEqual([
    { q: 'こんにちは', source: 'auto', target: 'en' },
    { q: `${INFLECTED}。`, source: 'auto', target: 'en' },
  ]);
});

test('leads to the settings if nothing translates, and keeps keys to itself', async ({
  page,
  problems,
}) => {
  await openBook(page);
  await select(page, INFLECTED, 'Translate');
  await expect(translation(page)).toContainText('No translation service set up');
  await button(page, 'Translation settings').click();
  await expect(page.getByRole('heading', { name: 'Translation' })).toBeFocused();

  await services(page).getByText('DeepL API Free').click();
  const key = page.getByLabel('API key');
  await expect(key).toHaveAttribute('type', 'password');
  await key.fill(KEY);
  await services(page).getByLabel('Translate into').selectOption({ label: 'German' });
  await expect.poll(() => settingsInDatabase(page)).toContain('"targetLanguage\\":\\"de');

  let isKeyRight = false;
  const headers: (string | undefined)[] = [];
  await page.route('**/relay/deepl/v2/translate', (route) => {
    headers.push(route.request().headers().authorization);
    return isKeyRight
      ? route.fulfill({
          json: { translations: [{ detected_source_language: 'JA', text: 'Ich aß nicht.' }] },
        })
      : route.fulfill({ status: 456, json: { message: `Quota of ${KEY}` } });
  });
  // The reader comes back to the passage, and it is tried again.
  const failing = page.waitForResponse('**/relay/deepl/v2/translate');
  await page.goBack();
  await waitForBook(page);
  await failing;
  await expect(translation(page)).toContainText('Your DeepL quota for this month is used up.');
  await expect(page.locator('body')).not.toContainText('secret-key');
  // Browsers always report a refusal. Nobody else may have written anything about it.
  expect(problems.splice(0)).toEqual([
    'error: Failed to load resource: the server responded with a status of 456 (Unknown)',
  ]);
  isKeyRight = true;
  await button(page, 'Try again').click();
  await expect(translation(page)).toContainText('Ich aß nicht.');
  await expect(translation(page)).toContainText('Japanese → German · DeepL');
  expect(headers).toEqual([`DeepL-Auth-Key ${KEY}`, `DeepL-Auth-Key ${KEY}`]);
});
