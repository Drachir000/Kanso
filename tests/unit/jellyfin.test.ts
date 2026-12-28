import { describe, expect, it } from 'vitest';
import {
  buildJellyfinAuthHeader,
  buildPluginUpdate,
  checkStatus,
  coverUrl,
  downloadUrl,
  fitToBook,
  itemsUrl,
  JellyfinError,
  knownItemsUrl,
  loginUrl,
  logoutUrl,
  NO_ITEM,
  normalizeServerUrl,
  playedUrl,
  pluginProgressUrl,
  positionKey,
  readItems,
  readLibraries,
  readLogin,
  readPlayedStates,
  readPluginConflict,
  readPluginProgress,
  redactSecrets,
  resolveProgress,
  viewsUrl,
} from '@/core/jellyfin';
import { isUnencrypted } from '@/core/server-url';

const BASE = 'http://nas.local:8096';
const USER = 'a'.repeat(32);
const LIBRARY = { id: 'b'.repeat(32), name: 'Books' };
const ITEM = 'c'.repeat(32);

const problemOf = (call: () => unknown) => {
  try {
    call();
  } catch (error) {
    if (error instanceof JellyfinError) return error.problem;
    throw error;
  }
  return null;
};

describe('the address of a server', () => {
  it.each([
    ['https://jellyfin.example.org', 'https://jellyfin.example.org'],
    [' http://192.168.1.20:8096/ ', 'http://192.168.1.20:8096'],
    ['192.168.1.20:8096', 'http://192.168.1.20:8096'],
    ['nas.local', 'http://nas.local'],
    ['https://example.org/jellyfin///', 'https://example.org/jellyfin'],
    ['http://nas.local:8096/web/#/home.html', BASE],
    ['http://nas.local:8096/web/index.html?a=b', BASE],
    ['https://example.org/jellyfin/web/', 'https://example.org/jellyfin'],
    ['https://example.org/webdav', 'https://example.org/webdav'],
    ['http://[fd00::1]:8096', 'http://[fd00::1]:8096'],
  ])('reads %s', (typed, url) => {
    expect(normalizeServerUrl(typed)).toBe(url);
  });

  it.each([
    '',
    '   ',
    'not an address',
    'ftp://nas.local',
    'file:///etc/passwd',
    'javascript://alert(1)',
    'http://',
    // The password would be shown and stored together with the address.
    'http://user:password@nas.local',
  ])('refuses "%s"', (typed) => {
    expect(normalizeServerUrl(typed)).toBeNull();
  });

  it('is only unencrypted if it leaves the device', () => {
    expect(isUnencrypted('http://192.168.1.20:8096')).toBe(true);
    expect(isUnencrypted('http://localhost.example.org')).toBe(true);
    for (const url of ['https://nas.local', 'http://localhost:8096', 'http://127.0.0.1:8096']) {
      expect(isUnencrypted(url)).toBe(false);
    }
  });
});

describe('the header', () => {
  const client = { deviceName: 'Android', deviceId: '1234-5678', appVersion: '0.1.0' };

  it('has the format of Jellyfin', () => {
    expect(buildJellyfinAuthHeader(client)).toBe(
      'MediaBrowser Client="Kanso", Device="Android", DeviceId="1234-5678", Version="0.1.0"',
    );
    expect(buildJellyfinAuthHeader({ ...client, accessToken: 'f00' })).toBe(
      'MediaBrowser Client="Kanso", Device="Android", DeviceId="1234-5678", Version="0.1.0", Token="f00"',
    );
  });

  it('cannot be broken by a value', () => {
    const deviceName = 'Bärbel’s "Pixel", Token="x"\r\nX-Evil: 1+1';
    const header = buildJellyfinAuthHeader({ ...client, deviceName });
    expect(header).toMatch(/^[\x20-\x7e]+$/);
    // The way the server takes it apart: at commas outside of quotes.
    const parts = header.slice('MediaBrowser '.length).split(/, (?=(?:[^"]*"[^"]*")*[^"]*$)/);
    const values = Object.fromEntries(
      parts.map((part) => {
        const [, name = '', value = ''] = /^(\w+)="([^"]*)"$/.exec(part) ?? [];
        return [name, decodeURIComponent(value.replaceAll('+', ' '))];
      }),
    );
    expect(values).toEqual({
      Client: 'Kanso',
      Device: deviceName,
      DeviceId: '1234-5678',
      Version: '0.1.0',
    });
  });
});

describe('addresses of requests', () => {
  it('are those of Jellyfin', () => {
    expect(loginUrl(BASE)).toBe(`${BASE}/Users/AuthenticateByName`);
    expect(logoutUrl(BASE)).toBe(`${BASE}/Sessions/Logout`);
    expect(viewsUrl(BASE, USER)).toBe(`${BASE}/Users/${USER}/Views`);
    expect(coverUrl(BASE, ITEM)).toBe(
      `${BASE}/Items/${ITEM}/Images/Primary?maxWidth=480&quality=85`,
    );
    expect(downloadUrl(BASE, ITEM)).toBe(`${BASE}/Items/${ITEM}/Download`);
    expect(playedUrl(BASE, USER, ITEM)).toBe(`${BASE}/Users/${USER}/PlayedItems/${ITEM}`);
    expect(pluginProgressUrl(BASE, ITEM)).toBe(`${BASE}/api/BookReader/books/${ITEM}/progress`);
    expect(pluginProgressUrl(BASE, NO_ITEM)).toContain('/00000000000000000000000000000000/');
  });

  it('keep the path of a server behind a proxy', () => {
    expect(viewsUrl('https://example.org/jellyfin', USER)).toBe(
      `https://example.org/jellyfin/Users/${USER}/Views`,
    );
  });

  it('ask for one part of a library', () => {
    const url = new URL(itemsUrl(BASE, USER, LIBRARY.id));
    expect(url.pathname).toBe(`/Users/${USER}/Items`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ParentId: LIBRARY.id,
      IncludeItemTypes: 'Book',
      Recursive: 'true',
      Fields: 'Overview,Path,ProviderIds,SeriesName,IndexNumber',
      SortBy: 'SortName',
      SortOrder: 'Ascending',
      StartIndex: '0',
      Limit: '60',
    });
    const query = {
      searchTerm: ' 転生 & more ',
      sort: 'added',
      startIndex: 60,
      limit: 20,
    } as const;
    const search = new URL(itemsUrl(BASE, USER, LIBRARY.id, query)).searchParams;
    expect(search.get('SearchTerm')).toBe('転生 & more');
    expect(search.get('SortBy')).toBe('DateCreated,SortName');
    expect(search.get('SortOrder')).toBe('Descending');
    expect(search.get('StartIndex')).toBe('60');
    expect(search.get('Limit')).toBe('20');
    const known = new URL(knownItemsUrl(BASE, USER, [ITEM, LIBRARY.id])).searchParams;
    expect(known.get('Ids')).toBe(`${ITEM},${LIBRARY.id}`);
  });
});

describe('answers', () => {
  it('to a login', () => {
    const answer = {
      AccessToken: 'f00',
      ServerId: LIBRARY.id,
      User: { Id: USER, Name: 'Reader', Policy: {} },
      SessionInfo: {},
    };
    expect(readLogin(answer)).toEqual({
      accessToken: 'f00',
      serverId: LIBRARY.id,
      userId: USER,
      username: 'Reader',
    });
    const broken: unknown[] = [
      null,
      '<html>',
      {},
      { ...answer, AccessToken: '' },
      { ...answer, User: {} },
      // Becomes the name of a folder.
      { ...answer, ServerId: '../databases' },
    ];
    for (const json of broken) expect(problemOf(() => readLogin(json))).toBe('not-jellyfin');
  });

  it('about libraries only leave those with books', () => {
    const view = (Id: string, Name: string, CollectionType?: string | null) => ({
      Id,
      Name,
      CollectionType,
    });
    const Items = [
      view('1', 'Films', 'movies'),
      view('2', 'Novels', 'books'),
      view('3', 'Mixed'),
      view('4', 'Playlists', null),
      { Name: 'Without an ID', CollectionType: 'books' },
      view('5', 'Manga', 'books'),
    ];
    expect(readLibraries({ Items })).toEqual([
      { id: '2', name: 'Novels' },
      { id: '5', name: 'Manga' },
    ]);
    expect(problemOf(() => readLibraries({ Items: 'none' }))).toBe('not-jellyfin');
  });

  const item = (more: object = {}) => ({ Id: ITEM, Name: 'A Book', ...more });
  const read = (more: object) => readItems({ Items: [item(more)] }, LIBRARY).items[0];

  it('about books become something useful', () => {
    expect(
      read({
        Path: '/media/Books/A Book v02.epub',
        SeriesName: 'A Series',
        IndexNumber: 2,
        ImageTags: { Primary: 'tag' },
        UserData: { Played: true, PlayCount: 1 },
      }),
    ).toEqual({
      id: ITEM,
      title: 'A Book',
      series: { name: 'A Series', index: 2 },
      filename: 'A Book v02.epub',
      format: 'epub',
      isSupported: true,
      coverTag: 'tag',
      isPlayed: true,
    });
  });

  it.each([
    [{ Path: 'D:\\Media\\Manga\\転生 第3巻.CBZ' }, '転生 第3巻.CBZ', 'cbz', true],
    [{ Path: '\\\\nas\\books\\a.cbr' }, 'a.cbr', 'cbr', true],
    [{ Path: '/books/a.pdf' }, 'a.pdf', 'pdf', false],
    [{ Container: 'epub' }, 'A Book.epub', 'epub', true],
    [{ Name: 'Who? 1/2', Container: 'cbz,zip' }, 'Who_ 1_2.cbz', 'cbz', true],
    // The content will tell.
    [{}, 'A Book', '', true],
    [{ Name: null }, ITEM, '', true],
  ])('name the file of %j', (more, filename, format, isSupported) => {
    expect(read(more)).toMatchObject({ filename, format, isSupported });
  });

  it('do not take the folder with all books for a series', () => {
    expect(read({ SeriesName: 'books', IndexNumber: 1 })).toMatchObject({ series: null });
    expect(read({ SeriesName: '', IndexNumber: 1 })).toMatchObject({ series: null });
    expect(read({ SeriesName: 'Other' })).toMatchObject({ series: { name: 'Other', index: null } });
  });

  it('may have entries and values that make no sense', () => {
    const odd = item({ IndexNumber: 'two', ImageTags: [], UserData: 'x', SeriesName: 5 });
    const page = readItems({ Items: [null, { Name: 'No ID' }, odd], TotalRecordCount: 9 }, LIBRARY);
    expect(page.items).toMatchObject([{ id: ITEM, series: null, coverTag: null, isPlayed: false }]);
    // The server counts all of them, so the next page starts after them.
    expect(page.nextIndex).toBe(3);
  });

  it('say if there is more', () => {
    const Items = [item(), item()];
    expect(readItems({ Items, TotalRecordCount: 5 }, LIBRARY, 0).nextIndex).toBe(2);
    expect(readItems({ Items, TotalRecordCount: 5 }, LIBRARY, 3).nextIndex).toBeNull();
    // Otherwise, "Show more" would never end.
    expect(readItems({ Items: [], TotalRecordCount: 5 }, LIBRARY, 2).nextIndex).toBeNull();
  });

  it('about known books', () => {
    const Items = [item({ UserData: { Played: true } }), item({ Id: 'other' })];
    expect([...readPlayedStates({ Items })]).toEqual([
      [ITEM, true],
      ['other', false],
    ]);
  });
});

describe('problems', () => {
  it.each([
    [200, null],
    [204, null],
    [301, 'moved'],
    [400, 'not-jellyfin'],
    [401, 'signed-out'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [503, 'server-down'],
  ])('status %i means %s', (status, problem) => {
    expect(problemOf(() => checkStatus(status))).toBe(problem);
  });

  it('never repeat a secret', () => {
    const answer = { AccessToken: 'secret-token', User: { Id: 'secret/user' } };
    let error: unknown = null;
    try {
      readLogin(answer);
    } catch (reason) {
      error = reason;
    }
    if (!(error instanceof JellyfinError)) throw new Error('Not a JellyfinError');
    expect(JSON.stringify([error, error.message, error.cause])).not.toContain('secret');

    const password = 'pä"ss&wörd';
    const text = `{"Pw":${JSON.stringify(password)}} ?p=${encodeURIComponent(password)} f00 ${password}`;
    expect(redactSecrets(text, [password, 'f00', ''])).toBe(
      '{"Pw":"[hidden]"} ?p=[hidden] [hidden] [hidden]',
    );
  });
});

describe('the plugin', () => {
  const saved = {
    percentage: 41.234,
    isFinished: false,
    lastReadAt: '2026-12-01T10:00:00.1234567Z',
    position: 'epubcfi(/6/4!/4/2)',
    currentPage: null,
    chapterIndex: 3,
  };

  it('is missing, or only has nothing to say about a book', () => {
    const nothing = { error: 'No reading progress found for this book.' };
    expect(readPluginProgress(404, nothing)).toEqual({ state: 'empty' });
    // What servers and proxies answer that do not know the address.
    const missing: [number, unknown][] = [
      [404, null],
      [404, ''],
      [404, { type: 'about:blank', title: 'Not Found', status: 404 }],
      [200, '<!doctype html>'],
      [200, {}],
      [204, null],
    ];
    for (const [status, json] of missing) {
      expect(readPluginProgress(status, json)).toEqual({ state: 'missing' });
    }
  });

  it('knows a position', () => {
    expect(readPluginProgress(200, saved)).toEqual({
      state: 'saved',
      progress: {
        percent: 41.234,
        cfi: 'epubcfi(/6/4!/4/2)',
        pageIndex: null,
        isFinished: false,
        lastReadAt: saved.lastReadAt,
      },
    });
    const conflict = { error: 'Conflict', serverProgress: saved };
    expect(readPluginConflict(conflict)).toMatchObject({ percent: 41.234 });
    expect(readPluginConflict({ error: 'Conflict' })).toBeNull();
  });

  it('may have a position from another app', () => {
    const other = { percentage: 250, lastReadAt: 'x', position: 'page=3', currentPage: 3 };
    const answer = readPluginProgress(200, other);
    if (answer.state !== 'saved') throw new Error('Not read');
    const { progress } = answer;
    expect(progress).toMatchObject({ percent: 100, cfi: null, pageIndex: 2, isFinished: false });
    expect(fitToBook(progress, { isComic: false, pageCount: null })).toMatchObject({
      pageIndex: null,
    });
    expect(fitToBook(progress, { isComic: true, pageCount: 2 })).toMatchObject({ pageIndex: 1 });
    const half = { ...progress, percent: 50, pageIndex: null };
    expect(fitToBook(half, { isComic: true, pageCount: 11 })).toMatchObject({ pageIndex: 5 });
    expect(fitToBook(half, { isComic: true, pageCount: null })).toMatchObject({ pageIndex: 0 });
  });

  it('gets what it understands', () => {
    const update = { percent: 12.3456, isFinished: false, pageCount: null, replaces: null };
    const ebook = { ...update, cfi: 'epubcfi(/6/4)', pageIndex: null };
    expect(JSON.parse(buildPluginUpdate(ebook))).toEqual({
      percentage: 12.35,
      isFinished: false,
      position: 'epubcfi(/6/4)',
    });
    const comic = { ...update, cfi: null, pageIndex: 0, pageCount: 24, replaces: saved.lastReadAt };
    expect(JSON.parse(buildPluginUpdate(comic))).toEqual({
      percentage: 12.35,
      isFinished: false,
      currentPage: 1,
      totalPages: 24,
      // To the last digit, because the server compares it.
      lastReadAt: '2026-12-01T10:00:00.1234567Z',
    });
  });

  it('has the same key for the same position', () => {
    const cfi = 'epubcfi(/6/4)';
    const ebook = { percent: 12.3456, cfi, pageIndex: null };
    expect(positionKey(ebook)).toBe(positionKey({ ...ebook, percent: 12.35 }));
    expect(positionKey(ebook)).not.toBe(positionKey({ ...ebook, percent: 13 }));
    const page = { percent: 5, cfi: null, pageIndex: 1 };
    expect(positionKey(page)).toBe(positionKey({ ...page, percent: 7 }));
    expect(positionKey(page)).not.toBe(positionKey({ ...page, pageIndex: 2 }));
  });
});

describe('who has the newer position', () => {
  const at = (pageIndex: number) => ({ percent: pageIndex, cfi: null, pageIndex });
  const local = (pageIndex: number, time: string) => ({
    ...at(pageIndex),
    updatedAt: Date.parse(time),
  });
  const remote = (pageIndex: number, lastReadAt: string) => ({ ...at(pageIndex), lastReadAt });
  const [EARLY, LATE] = ['2026-12-01T10:00:00Z', '2026-12-02T10:00:00Z'];
  const key = (pageIndex: number) => positionKey(at(pageIndex));

  it('is clear if there is only one', () => {
    const lastExchanged = null;
    expect(resolveProgress({ local: null, remote: null, lastExchanged })).toBe('none');
    expect(resolveProgress({ local: local(1, EARLY), remote: null, lastExchanged })).toBe('push');
    expect(resolveProgress({ local: null, remote: remote(1, EARLY), lastExchanged })).toBe('pull');
  });

  it('does not matter if they are the same', () => {
    for (const [here, there] of [
      [EARLY, LATE],
      [LATE, EARLY],
    ] as const) {
      const both = { local: local(5, here), remote: remote(5, there), lastExchanged: null };
      expect(resolveProgress(both)).toBe('none');
    }
  });

  it('is the side that has changed, whatever the clocks say', () => {
    const lastExchanged = key(5);
    // Read on a train, after the server got the older position with a delay.
    expect(
      resolveProgress({ local: local(9, EARLY), remote: remote(5, LATE), lastExchanged }),
    ).toBe('push');
    expect(
      resolveProgress({ local: local(5, LATE), remote: remote(3, EARLY), lastExchanged }),
    ).toBe('pull');
  });

  it('is decided by time if both have changed', () => {
    for (const lastExchanged of [null, key(5)]) {
      expect(
        resolveProgress({ local: local(9, EARLY), remote: remote(7, LATE), lastExchanged }),
      ).toBe('pull');
      expect(
        resolveProgress({ local: local(9, LATE), remote: remote(7, EARLY), lastExchanged }),
      ).toBe('push');
      // Without a time that makes sense, what is on this device stays.
      expect(
        resolveProgress({ local: local(9, EARLY), remote: remote(7, 'soon'), lastExchanged }),
      ).toBe('push');
    }
  });
});
