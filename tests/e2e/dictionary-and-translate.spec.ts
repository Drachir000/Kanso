import { readFile } from 'node:fs/promises';
import type { Page, Route } from '@playwright/test';
import { buildJmdictFiles, buildWordnetZip, POLISH_TAR_XZ } from '../fixtures/dictionary-sources';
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

async function openAgain(page: Page, title: string = KANJI_BOOK.title): Promise<void> {
  await allBooks(page).getByRole('button', { name: title }).first().click();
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
  await expect(dictionary(page)).toContainText('No Japanese dictionary installed');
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

const HARBOUR_BOOK = {
  title: 'The Two Harbours',
  language: 'en-GB',
  chapterTexts: [['The ships lay in two harbours. Nobody went ashore.']],
} as const;
const WORDNET = '**/relay/dictionary/en-word.net/downloads/english-wordnet-2026-json.zip';
const DOWNLOAD_ENGLISH = 'Download English Dictionary (9.4 MB)';

const file = (bytes: Uint8Array | undefined, contentType: string) => ({
  body: Buffer.from(bytes ?? []),
  contentType,
});

async function openEnglishBook(page: Page): Promise<void> {
  await page.goto('/#/');
  await importBooks(page, epubFile('harbours.epub', HARBOUR_BOOK));
  await openAgain(page, HARBOUR_BOOK.title);
}

test('installs the dictionary for the language of the book with one tap', async ({ page }) => {
  const zip = buildWordnetZip();
  let requests = 0;
  let send = () => {};
  const isSent = new Promise<void>((resolve) => (send = resolve));
  await page.route(WORDNET, async (route) => {
    requests += 1;
    await isSent;
    await route.fulfill(file(zip, 'application/zip'));
  });
  await openEnglishBook(page);
  await select(page, 'harbours', 'Dictionary');
  const offer = dictionary(page).getByRole('region', { name: 'English dictionary' });
  await expect(offer).toContainText('No English dictionary installed');
  await expect(offer).toContainText('Open English WordNet, about 140,000 words, CC BY 4.0.');
  // Nothing is downloaded without that tap.
  expect(requests).toBe(0);

  // Preparing such a small dictionary is over in a moment.
  await page.evaluate(() => {
    const seen = new Set<string>();
    new MutationObserver(() => {
      const label = document.querySelector('progress')?.getAttribute('aria-label');
      if (label) document.documentElement.dataset.phases = [...seen.add(label)].join(' ');
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });
  await offer.getByRole('button', { name: DOWNLOAD_ENGLISH }).click();
  await expect(offer.getByRole('progressbar', { name: 'Downloading…' })).toBeVisible();
  await expect(offer.getByRole('button', { name: 'Cancel' })).toBeVisible();
  send();

  // The answer comes without asking again.
  await expect(dictionary(page)).toContainText('harbours → harbour');
  const entries = dictionary(page).getByRole('article');
  await expect(entries.nth(0)).toContainText('a place where ships are safe');
  await expect(entries.nth(1)).toContainText('keep in one’s mind');
  await expect(offer).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute(
    'data-phases',
    'Downloading… Preparing dictionary…',
  );

  await page.getByRole('searchbox').fill('went');
  await expect(dictionary(page)).toContainText('went → go');
  await page.getByRole('searchbox').fill('lighthouse');
  await expect(dictionary(page).getByRole('article')).toContainText('guides ships');
  expect(requests).toBe(1);
});

test('can cancel a download, and explains why one did not work', async ({ page, problems }) => {
  await openEnglishBook(page);
  await select(page, 'harbours', 'Dictionary');
  const start = button(page, DOWNLOAD_ENGLISH);

  // Never answers.
  await page.route(WORDNET, () => undefined);
  const cancelled = page.waitForEvent('requestfailed');
  await start.click();
  await button(page, 'Cancel').click();
  await cancelled;
  await expect(start).toBeEnabled();
  await expect(dictionary(page).getByRole('alert')).toHaveCount(0);

  // A server that only has the files of the app.
  await page.route(WORDNET, (route) => route.fulfill(file(undefined, 'text/html')));
  await start.click();
  await expect(dictionary(page).getByRole('alert')).toContainText('start Kanso on this computer');

  const damaged = buildWordnetZip().slice(0, 500);
  await page.route(WORDNET, (route) => route.fulfill(file(damaged, 'application/zip')));
  await start.click();
  await expect(dictionary(page).getByRole('alert')).toContainText('Couldn’t prepare');
  expect(problems.splice(0)).toEqual([expect.stringContaining('Could not build the dictionary')]);

  await page.route(WORDNET, (route) => route.fulfill(file(buildWordnetZip(), 'application/zip')));
  await start.click();
  await expect(dictionary(page).getByRole('article').first()).toContainText('ships are safe');
});

test('installs a dictionary in the settings, which then works offline', async ({ page }) => {
  const [words, kanji] = buildJmdictFiles();
  const requests: string[] = [];
  await page.route('**/relay/dictionary/www.edrdg.org/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/relay/dictionary/', '');
    requests.push(path);
    return route.fulfill(file(path.endsWith('JMdict_e.gz') ? words : kanji, 'application/x-gzip'));
  });
  await openSettings(page);
  const available = dictionaries(page).getByRole('region', { name: 'Available' });
  const installed = dictionaries(page).getByRole('region', { name: 'Installed' });
  const name = 'JMdict (Japanese – English)';
  const offer = available.getByRole('listitem', { name });
  await expect(offer).toContainText('Japanese · about 340,000 words · EDRDG · CC BY-SA 4.0');
  await expect(installed).toHaveCount(0);
  await offer.getByRole('button', { name: `Install ${name} (12 MB)` }).click();
  await expect(installed.getByRole('article', { name })).toContainText('17 words · 5 kanji');
  await expect(offer).toHaveCount(0);
  await expect(toast(page)).toContainText(`Added “${name}”.`);
  expect(requests).toEqual([
    'www.edrdg.org/pub/Nihongo/JMdict_e.gz',
    'www.edrdg.org/kanjidic/kanjidic2.xml.gz',
  ]);

  await page.reload();
  await expect(installed.getByRole('article', { name })).toContainText('edrdg.org');
  await expect(available.getByRole('listitem', { name: 'Open English WordNet' })).toBeVisible();
  await openBook(page);
  await select(page, INFLECTED, 'Dictionary');
  await expect(dictionary(page).getByRole('article', { name: '食べる' })).toBeVisible();
  await expect(dictionary(page).getByRole('region', { name: 'Kanji' })).toContainText('eat, food');
  expect(requests).toHaveLength(2);
});

test('finds dictionaries for other languages', async ({ page }) => {
  const LIST = 'https://freedict.org/freedict-database.json';
  const ARCHIVE = 'dictionaries/pol-eng/0.1/freedict-pol-eng-0.1.src.tar.xz';
  const dictionaryOf = (pair: string, path: string) => ({
    name: pair,
    headwords: '2',
    releases: [
      {
        URL: `https://download.freedict.org/${path}`,
        platform: 'src',
        size: '740',
        version: '0.1',
      },
    ],
  });
  let requests = 0;
  await page.route(LIST, (route) => {
    requests += 1;
    return route.fulfill({
      json: [
        dictionaryOf('pol-eng', ARCHIVE),
        dictionaryOf('cym-eng', ARCHIVE.replaceAll('pol', 'cym')),
        { software: {} },
      ],
      headers: { 'access-control-allow-origin': '*' },
    });
  });
  await page.route(`**/relay/dictionary/download.freedict.org/${ARCHIVE}`, (route) =>
    route.fulfill(file(POLISH_TAR_XZ, 'application/x-xz')),
  );
  await openSettings(page);
  await expect(dictionaries(page).getByText('German – English')).toBeVisible();
  expect(requests).toBe(0);
  await button(page, 'Browse more languages').click();
  await expect(dictionaries(page).getByText('Welsh – English')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Find a language' }).fill('pol');
  await expect(dictionaries(page).getByText('Welsh – English')).toHaveCount(0);
  await button(page, 'Install Polish – English (740 B)').click();
  const row = dictionaries(page).getByRole('article', { name: 'Polish – English' });
  await expect(row).toContainText('Licensed under the Test License.');
  await expect(dictionaries(page)).toContainText('No dictionary found.');
  expect(requests).toBe(1);
});

test('only passes dictionaries on, and only when they are downloaded', async ({ page }) => {
  // The first one is allowed, but nobody can send anything there. None of these leaves the computer.
  const relay = '/relay/dictionary/';
  const allowed = await page.request.post(`${relay}www.edrdg.org/pub/Nihongo/JMdict_e.gz`);
  expect(allowed.status()).toBe(404);
  for (const path of ['www.edrdg.org/', 'www.edrdg.org/pub/Nihongo/JMdict.gz', 'example.org/']) {
    // The page of the app.
    expect(await (await page.request.get(relay + path)).text()).toContain('<div id="root">');
  }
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
