import { z } from 'zod';
import { extensionOf, isBookFilename } from './device-path';
import { replaceUnsafeCharacters } from './file-name';
import { clampPercent } from './reading-progress';
import { normalizeSeriesKey } from './series-parser';
import { parseServerUrl } from './server-url';
import type { EpochMs } from './types';

/*
 * How Kanso talks to a Jellyfin server (SPEC.md §7A). Only builds requests and reads answers. The
 * token belongs into the header and nowhere else, because servers and proxies log addresses.
 */

/** An address as people type it, or copy it from the browser. Null if it is none. */
export const normalizeServerUrl = (typed: string): string | null =>
  parseServerUrl(typed)?.replace(/\/web(?:\/.*)?$/, '') ?? null;

export interface JellyfinClientInfo {
  /** What the server lists this device as. */
  deviceName: string;
  deviceId: string;
  appVersion: string;
  /** Missing before the login. */
  accessToken?: string;
}

/** Jellyfin decodes every value, so quotes, commas and umlauts are safe like this. */
export function buildJellyfinAuthHeader({
  deviceName,
  deviceId,
  appVersion,
  accessToken,
}: JellyfinClientInfo): string {
  const values = [
    ['Client', 'Kanso'],
    ['Device', deviceName],
    ['DeviceId', deviceId],
    ['Version', appVersion],
    ...(accessToken === undefined ? [] : [['Token', accessToken]]),
  ];
  const parts = values.map(([name, value = '']) => `${name}="${encodeURIComponent(value)}"`);
  return `MediaBrowser ${parts.join(', ')}`;
}

export const JELLYFIN_SORTS = ['title', 'added'] as const;
export type JellyfinSort = (typeof JELLYFIN_SORTS)[number];

export interface ItemsQuery {
  searchTerm?: string;
  sort?: JellyfinSort;
  startIndex?: number;
  limit?: number;
}

const ITEM_FIELDS = 'Overview,Path,ProviderIds,SeriesName,IndexNumber';
const SORT_ORDERS: Readonly<Record<JellyfinSort, [by: string, order: string]>> = {
  title: ['SortName', 'Ascending'],
  added: ['DateCreated,SortName', 'Descending'],
};

const address = (
  baseUrl: string,
  path: readonly string[],
  query: Readonly<Record<string, string | number>> = {},
): string => {
  const search = Object.entries(query).map(
    ([name, value]) => `${name}=${encodeURIComponent(value)}`,
  );
  const end = search.length > 0 ? `?${search.join('&')}` : '';
  return `${baseUrl}/${path.map(encodeURIComponent).join('/')}${end}`;
};

export const loginUrl = (baseUrl: string): string =>
  address(baseUrl, ['Users', 'AuthenticateByName']);

export const logoutUrl = (baseUrl: string): string => address(baseUrl, ['Sessions', 'Logout']);

export const viewsUrl = (baseUrl: string, userId: string): string =>
  address(baseUrl, ['Users', userId, 'Views']);

export function itemsUrl(
  baseUrl: string,
  userId: string,
  libraryId: string,
  { searchTerm = '', sort = 'title', startIndex = 0, limit = 60 }: ItemsQuery = {},
): string {
  const [sortBy, sortOrder] = SORT_ORDERS[sort];
  const term = searchTerm.trim();
  return address(baseUrl, ['Users', userId, 'Items'], {
    ParentId: libraryId,
    IncludeItemTypes: 'Book',
    Recursive: 'true',
    Fields: ITEM_FIELDS,
    ...(term && { SearchTerm: term }),
    SortBy: sortBy,
    SortOrder: sortOrder,
    StartIndex: startIndex,
    Limit: limit,
  });
}

/** Asks for books that are known already, to find out if they are marked as played. */
export const knownItemsUrl = (
  baseUrl: string,
  userId: string,
  itemIds: readonly string[],
): string => address(baseUrl, ['Users', userId, 'Items'], { Ids: itemIds.join(',') });

export const coverUrl = (baseUrl: string, itemId: string): string =>
  address(baseUrl, ['Items', itemId, 'Images', 'Primary'], { maxWidth: 480, quality: 85 });

export const downloadUrl = (baseUrl: string, itemId: string): string =>
  address(baseUrl, ['Items', itemId, 'Download']);

/** `POST` marks a book as played, `DELETE` takes that back. */
export const playedUrl = (baseUrl: string, userId: string, itemId: string): string =>
  address(baseUrl, ['Users', userId, 'PlayedItems', itemId]);

/** Of the optional plugin. `GET` and `PUT`. */
export const pluginProgressUrl = (baseUrl: string, itemId: string): string =>
  address(baseUrl, ['api', 'BookReader', 'books', itemId, 'progress']);

/** No book has this one. Asking the plugin for it shows whether there is a plugin. */
export const NO_ITEM = '00000000000000000000000000000000';

/** They become parts of file names and addresses. */
const idSchema = z.string().regex(/^[\w-]{1,64}$/);

/** One entry that makes no sense must not hide all others. */
const listOf = <T>(entry: z.ZodType<T, z.ZodTypeDef, unknown>) =>
  z.array(z.unknown()).transform((entries) => ({
    /** Including the ones that make no sense, because the server counts them, too. */
    received: entries.length,
    entries: entries.flatMap((one) => {
      const parsed = entry.safeParse(one);
      return parsed.success ? [parsed.data] : [];
    }),
  }));

const optionalText = z.string().trim().catch('');

export const authResponseSchema = z.object({
  AccessToken: z.string().min(1),
  ServerId: idSchema,
  User: z.object({ Id: idSchema, Name: optionalText }),
});

export const viewsResponseSchema = z.object({
  Items: listOf(
    z.object({
      Id: idSchema,
      Name: optionalText,
      CollectionType: z.string().nullish().catch(null),
    }),
  ),
});

const itemSchema = z.object({
  Id: idSchema,
  Name: optionalText,
  SeriesName: optionalText,
  IndexNumber: z.number().finite().nullish().catch(null),
  Path: optionalText,
  Container: optionalText,
  ImageTags: z.object({ Primary: z.string() }).nullish().catch(null),
  UserData: z.object({ Played: z.boolean() }).nullish().catch(null),
});
type RawItem = z.infer<typeof itemSchema>;

export const itemsResponseSchema = z.object({
  Items: listOf(itemSchema),
  TotalRecordCount: z.number().int().nonnegative().catch(0),
});

export const bookReaderProgressSchema = z.object({
  percentage: z.number().finite().transform(clampPercent),
  isFinished: z.boolean().catch(false),
  lastReadAt: z.string(),
  position: z.string().nullish().catch(null),
  currentPage: z.number().int().positive().nullish().catch(null),
});

export interface JellyfinLibrary {
  id: string;
  name: string;
}

export interface JellyfinSeries {
  name: string;
  index: number | null;
}

export interface JellyfinItem {
  id: string;
  title: string;
  /** Null if there is none, or if Jellyfin only has the name of a folder. */
  series: JellyfinSeries | null;
  /** What the file is called on the server. */
  filename: string;
  /** Such as `epub`. Empty if the server does not tell. */
  format: string;
  /** False if Kanso already knows that it cannot open the file. */
  isSupported: boolean;
  /** Changes together with the cover. Null if there is no cover. */
  coverTag: string | null;
  isPlayed: boolean;
}

export interface JellyfinPage {
  items: JellyfinItem[];
  /** Where the next page starts. Null if this is the last one. */
  nextIndex: number | null;
}

export function readLibraries(json: unknown): JellyfinLibrary[] {
  const { Items } = parse(viewsResponseSchema, json);
  return Items.entries
    .filter(({ CollectionType }) => CollectionType === 'books')
    .map(({ Id, Name }) => ({ id: Id, name: Name || 'Books' }));
}

export function readItems(json: unknown, library: JellyfinLibrary, startIndex = 0): JellyfinPage {
  const { Items, TotalRecordCount } = parse(itemsResponseSchema, json);
  const nextIndex = startIndex + Items.received;
  return {
    items: Items.entries.map((item) => toItem(item, library.name)),
    nextIndex: Items.received > 0 && nextIndex < TotalRecordCount ? nextIndex : null,
  };
}

/** Which of the books are marked as played. Books that are gone are missing. */
export function readPlayedStates(json: unknown): Map<string, boolean> {
  const { Items } = parse(itemsResponseSchema, json);
  return new Map(Items.entries.map(({ Id, UserData }) => [Id, UserData?.Played ?? false]));
}

export interface JellyfinLogin {
  accessToken: string;
  serverId: string;
  userId: string;
  /** Written the way the server does. */
  username: string;
}

export function readLogin(json: unknown): JellyfinLogin {
  const { AccessToken, ServerId, User } = parse(authResponseSchema, json);
  return { accessToken: AccessToken, serverId: ServerId, userId: User.Id, username: User.Name };
}

function toItem(item: RawItem, libraryName: string): JellyfinItem {
  const filename = filenameOf(item);
  const format = extensionOf(filename);
  return {
    id: item.Id,
    title: item.Name || filename,
    series: seriesOf(item, libraryName),
    filename,
    format,
    isSupported: format === '' || isBookFilename(filename),
    coverTag: item.ImageTags?.Primary ?? null,
    isPlayed: item.UserData?.Played ?? false,
  };
}

/** The real name of the file, because series are detected by it. Works for Windows servers, too. */
export function filenameOf({ Id, Name, Path, Container }: RawItem): string {
  const name = Path.split(/[/\\]/).at(-1) ?? '';
  if (name !== '') return name;
  const title = replaceUnsafeCharacters(Name) || Id;
  // Several containers are separated by commas. Kanso looks at the content anyway.
  const [container = ''] = Container.toLowerCase().split(',');
  return /^[a-z\d]+$/.test(container) ? `${title}.${container}` : title;
}

/**
 * If the name of a file says nothing about a series, Jellyfin takes the name of its folder. For most
 * books, that is the one with all books of the library.
 */
function seriesOf({ SeriesName, IndexNumber }: RawItem, libraryName: string) {
  const isFolder = normalizeSeriesKey(SeriesName) === normalizeSeriesKey(libraryName);
  if (SeriesName === '' || isFolder) return null;
  return { name: SeriesName, index: IndexNumber ?? null };
}

/** A position in a book, as far as other apps understand it. */
export interface ExchangedPosition {
  /** 0..100. */
  percent: number;
  /** The CFI of an ebook. */
  cfi: string | null;
  /** The page of a comic, counted from 0. */
  pageIndex: number | null;
}

export interface RemoteProgress extends ExchangedPosition {
  isFinished: boolean;
  /** When the server received it, exactly as it says so. */
  lastReadAt: string;
}

export type PluginAnswer =
  /** The server does not have the plugin. */
  | { state: 'missing' }
  /** Nobody has read this book yet. */
  | { state: 'empty' }
  | { state: 'saved'; progress: RemoteProgress };

const pluginProblemSchema = z.object({ error: z.string() });
const pluginConflictSchema = z.object({ serverProgress: bookReaderProgressSchema });

/**
 * Both a server without the plugin and a book without progress answer with 404. Only the plugin says
 * why. Some proxies answer with a page of their own instead, which means the same.
 */
export function readPluginProgress(status: number, json: unknown): PluginAnswer {
  if (status === 404 && pluginProblemSchema.safeParse(json).success) return { state: 'empty' };
  const progress = bookReaderProgressSchema.safeParse(json);
  if (status !== 200 || !progress.success) return { state: 'missing' };
  return { state: 'saved', progress: toRemoteProgress(progress.data) };
}

/** What the server has instead, after it refused older progress. Null if it does not say. */
export function readPluginConflict(json: unknown): RemoteProgress | null {
  const conflict = pluginConflictSchema.safeParse(json);
  return conflict.success ? toRemoteProgress(conflict.data.serverProgress) : null;
}

function toRemoteProgress(raw: z.infer<typeof bookReaderProgressSchema>): RemoteProgress {
  const { percentage, position, currentPage, isFinished, lastReadAt } = raw;
  return {
    percent: percentage,
    // Other apps may store anything in there.
    cfi: position?.startsWith('epubcfi(') ? position : null,
    pageIndex: currentPage ? currentPage - 1 : null,
    isFinished,
    lastReadAt,
  };
}

/**
 * Only keeps what Kanso uses for this kind of book. Other apps may save pages for an ebook as well,
 * or nothing but the percentage for a comic.
 */
export function fitToBook(
  remote: RemoteProgress,
  { isComic, pageCount }: { isComic: boolean; pageCount: number | null },
): RemoteProgress {
  if (!isComic) return { ...remote, pageIndex: null };
  const last = pageCount === null ? null : Math.max(0, pageCount - 1);
  const pageIndex = remote.pageIndex ?? Math.round(((last ?? 0) * remote.percent) / 100);
  return { ...remote, cfi: null, pageIndex: last === null ? pageIndex : Math.min(last, pageIndex) };
}

export interface PluginUpdate extends ExchangedPosition {
  isFinished: boolean;
  pageCount: number | null;
  /** Of the progress that this one replaces. Null if there was none. */
  replaces: string | null;
}

export function buildPluginUpdate(update: PluginUpdate): string {
  const { percent, cfi, pageIndex, pageCount, isFinished, replaces } = update;
  return JSON.stringify({
    percentage: roundPercent(percent),
    isFinished,
    ...(cfi !== null && { position: cfi }),
    ...(pageIndex !== null && { currentPage: pageIndex + 1 }),
    ...(pageIndex !== null && pageCount !== null && { totalPages: pageCount }),
    ...(replaces !== null && { lastReadAt: replaces }),
  });
}

const roundPercent = (percent: number) => Math.round(clampPercent(percent) * 100) / 100;

/** The same for the same position, on every device. */
export const positionKey = ({ percent, cfi, pageIndex }: ExchangedPosition): string =>
  JSON.stringify(pageIndex === null ? [roundPercent(percent), cfi] : [pageIndex]);

/**
 * Who has the newer position. The server only knows when it received something, which can be days
 * after it was read. So the times only decide if both sides have changed since they last agreed.
 */
export function resolveProgress({
  local,
  remote,
  lastExchanged,
}: {
  local: (ExchangedPosition & { updatedAt: EpochMs }) | null;
  remote: Pick<RemoteProgress, keyof ExchangedPosition | 'lastReadAt'> | null;
  /** `positionKey()` of what both sides had after the last sync. */
  lastExchanged: string | null;
}): 'push' | 'pull' | 'none' {
  if (!local) return remote ? 'pull' : 'none';
  if (!remote) return 'push';
  const [here, there] = [positionKey(local), positionKey(remote)];
  if (here === there) return 'none';
  if (there === lastExchanged) return 'push';
  if (here === lastExchanged) return 'pull';
  const remoteTime = Date.parse(remote.lastReadAt);
  return remoteTime > local.updatedAt ? 'pull' : 'push';
}

export type JellyfinProblem =
  /** What was typed is no address of a server. */
  | 'no-address'
  /** Something answers there, but no Jellyfin server. */
  | 'not-jellyfin'
  | 'wrong-login'
  /** The server does not accept the token any more. */
  | 'signed-out'
  /** This user may not do that, such as download files. */
  | 'forbidden'
  /** The book is gone. */
  | 'not-found'
  /** The server has a problem of its own. */
  | 'server-down'
  /** The server says that it has another address. */
  | 'moved'
  | 'unreachable'
  | 'blocked'
  | 'timeout'
  | 'no-local-access';

/** Says what is wrong, and nothing about the request. */
export class JellyfinError extends Error {
  override readonly name = 'JellyfinError';

  constructor(readonly problem: JellyfinProblem) {
    super(`Jellyfin: ${problem}`);
  }
}

/** Throws for every answer that is no success. */
export function checkStatus(status: number): void {
  if (status >= 200 && status <= 299) return;
  throw new JellyfinError(problemOfStatus(status));
}

function problemOfStatus(status: number): JellyfinProblem {
  if (status === 401) return 'signed-out';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-found';
  if (status >= 500) return 'server-down';
  return status >= 300 && status <= 399 ? 'moved' : 'not-jellyfin';
}

/** For messages that somebody else wrote, before they go into a log. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  return secrets
    .filter((secret) => secret !== '')
    .flatMap((secret) => [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)])
    .reduce((redacted, secret) => redacted.replaceAll(secret, '[hidden]'), text);
}

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, json: unknown): T {
  const parsed = schema.safeParse(json);
  // The error of Zod would contain parts of the answer, and with it maybe the token.
  if (!parsed.success) throw new JellyfinError('not-jellyfin');
  return parsed.data;
}
