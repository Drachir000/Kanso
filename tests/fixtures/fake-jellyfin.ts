import { createPng } from './png';

/*
 * A Jellyfin server with a few synthetic books. It only answers what Kanso asks for, in the way that
 * versions 10.11 and 12.4 do, and never touches the network. Used by unit and browser tests.
 */

export const USERNAME = 'reader';
export const PASSWORD = 'pass"word&with+signs';
export const TOKEN = 'f00dfacef00dfacef00dfacef00dface';
export const SERVER_ID = '5e'.repeat(16);
export const USER_ID = 'ab'.repeat(16);

export interface FakeItem {
  id: string;
  name: string;
  /** Where the file is on the server. */
  path: string;
  file: Uint8Array;
  libraryId: string;
  seriesName?: string;
  indexNumber?: number;
  cover?: Uint8Array;
  isPlayed?: boolean;
}

export interface FakeRequest {
  method: string;
  url: string;
  headers: Readonly<Record<string, string>>;
  body: string;
}

export interface FakeAnswer {
  status: number;
  contentType: string;
  body: string | Uint8Array;
}

interface Saved {
  percentage: number;
  isFinished: boolean;
  lastReadAt: string;
  position?: string | null;
  currentPage?: number | null;
}

/** A readable ID in the format of Jellyfin. */
export const fakeId = (number: number): string =>
  String(number).padStart(32, '0').replace('0', 'c');

const json = (status: number, value: unknown): FakeAnswer => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(value),
});
const nothing = (status: number): FakeAnswer => ({ status, contentType: 'text/plain', body: '' });

export class FakeJellyfin {
  libraries = [
    { id: fakeId(901), name: 'Books', type: 'books' },
    { id: fakeId(902), name: 'Films', type: 'movies' },
  ];
  items: FakeItem[] = [];
  /** Tokens that work. */
  tokens = new Set<string>();
  hasPlugin = false;
  /** What the plugin has saved, by book. */
  progress = new Map<string, Saved>();
  mayDownload = true;
  /** Answers everything with this status instead. */
  brokenWith: number | null = null;
  readonly requests: FakeRequest[] = [];
  /** The clock of the server. */
  now = () => new Date().toISOString();

  constructor(readonly baseUrl: string) {}

  /** Such as `POST /Users/…/PlayedItems/…`, without those that only read. */
  get changes(): string[] {
    return this.requests
      .filter(({ method }) => method !== 'GET')
      .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
  }

  item(id: string): FakeItem {
    const item = this.items.find((one) => one.id === id);
    if (!item) throw new Error(`No item ${id}`);
    return item;
  }

  answer(request: FakeRequest): FakeAnswer {
    this.requests.push(request);
    if (this.brokenWith !== null) return nothing(this.brokenWith);
    const { method, body } = request;
    const url = new URL(request.url);
    const path = url.pathname.split('/').slice(1).map(decodeURIComponent);
    const authorization = request.headers.authorization ?? request.headers.Authorization ?? '';
    if (!authorization.startsWith('MediaBrowser Client="Kanso", ')) return nothing(401);

    if (url.pathname === '/Users/AuthenticateByName') return this.logIn(body);
    const token = /, Token="([^"]*)"/.exec(authorization)?.[1] ?? '';
    if (!this.tokens.has(token)) return nothing(401);
    if (url.pathname === '/Sessions/Logout') {
      this.tokens.delete(token);
      return nothing(204);
    }

    const [first, id = '', third, fourth = ''] = path;
    if (first === 'api') return this.answerPlugin(method, path, body);
    if (first === 'Items') {
      const item = this.items.find((one) => one.id === id);
      if (third === 'Images' && item?.cover) {
        return { status: 200, contentType: 'image/png', body: item.cover };
      }
      if (third !== 'Download' || !item) return nothing(404);
      if (!this.mayDownload) return nothing(403);
      return { status: 200, contentType: 'application/octet-stream', body: item.file };
    }
    if (first !== 'Users' || id !== USER_ID) return nothing(404);
    if (third === 'Views') return json(200, { Items: this.libraries.map(toView) });
    if (third === 'Items') return this.list(url.searchParams);
    if (third !== 'PlayedItems') return nothing(404);
    const item = this.items.find((one) => one.id === fourth);
    if (!item) return nothing(404);
    item.isPlayed = method === 'POST';
    return json(200, { Played: item.isPlayed });
  }

  private logIn(body: string): FakeAnswer {
    const { Username, Pw } = JSON.parse(body) as { Username: string; Pw: string };
    if (Username !== USERNAME || Pw !== PASSWORD) return nothing(401);
    this.tokens.add(TOKEN);
    const User = { Id: USER_ID, Name: 'Reader', HasPassword: true };
    return json(200, { AccessToken: TOKEN, ServerId: SERVER_ID, User, SessionInfo: {} });
  }

  private list(query: URLSearchParams): FakeAnswer {
    const ids = query.get('Ids')?.split(',');
    const term = query.get('SearchTerm')?.toLowerCase() ?? '';
    const found = this.items.filter((item) =>
      ids
        ? ids.includes(item.id)
        : item.libraryId === query.get('ParentId') && item.name.toLowerCase().includes(term),
    );
    const isNewestFirst = query.get('SortBy')?.startsWith('DateCreated');
    if (isNewestFirst) found.reverse();
    else found.sort((a, b) => a.name.localeCompare(b.name));
    const start = Number(query.get('StartIndex') ?? 0);
    const end = start + Number(query.get('Limit') ?? found.length);
    return json(200, {
      Items: found.slice(start, end).map(toDto),
      TotalRecordCount: found.length,
      StartIndex: start,
    });
  }

  private answerPlugin(method: string, path: string[], body: string): FakeAnswer {
    const [, name, books, id = '', progress] = path;
    const isKnown = name === 'BookReader' && books === 'books' && progress === 'progress';
    if (!this.hasPlugin || !isKnown) return nothing(404);
    const saved = this.progress.get(id);
    if (method === 'GET') {
      if (saved) return json(200, saved);
      return json(404, { error: 'No reading progress found for this book.' });
    }
    if (method !== 'PUT') return nothing(405);
    if (!this.items.some((item) => item.id === id)) return json(404, { error: 'Book not found.' });
    const update = JSON.parse(body) as Partial<Saved> & { percentage: number };
    // An update with an older time comes from somebody who does not know the latest progress.
    if (saved && update.lastReadAt !== undefined && update.lastReadAt < saved.lastReadAt) {
      return json(409, { error: 'Conflict', serverProgress: saved });
    }
    this.progress.set(id, {
      percentage: update.percentage,
      isFinished: update.isFinished ?? false,
      position: update.position ?? null,
      currentPage: update.currentPage ?? null,
      lastReadAt: this.now(),
    });
    return json(200, { status: 'updated' });
  }
}

const toView = ({ id, name, type }: FakeJellyfin['libraries'][number]) => ({
  Id: id,
  Name: name,
  Type: 'CollectionFolder',
  CollectionType: type,
});

const toDto = (item: FakeItem) => ({
  Id: item.id,
  Name: item.name,
  ServerId: SERVER_ID,
  Type: 'Book',
  Path: item.path,
  SeriesName: item.seriesName ?? '',
  ...(item.indexNumber !== undefined && { IndexNumber: item.indexNumber }),
  ImageTags: item.cover ? { Primary: `tag-${item.id}` } : {},
  UserData: { Played: item.isPlayed ?? false, PlayCount: 0, Key: item.id, ItemId: item.id },
});

/** Every number makes another picture. */
export const fakeCover = (number: number): Uint8Array =>
  createPng(48 + number, 72, (_x, y) => (y % 12 < 6 ? [number * 40, 90, 160] : [250, 245, 235]));
