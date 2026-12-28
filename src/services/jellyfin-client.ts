import { getAdapters } from '@/adapters';
import { HttpError, type DownloadProgress, type HttpProblem } from '@/adapters/http/types';
import {
  buildJellyfinAuthHeader,
  checkStatus,
  JellyfinError,
  loginUrl,
  readLogin,
  redactSecrets,
  type JellyfinLogin,
  type JellyfinProblem,
} from '@/core/jellyfin';
import type { JellyfinServer } from '@/core/types';

/*
 * Requests to Jellyfin servers. This is the only file that sees tokens and passwords. Everything
 * rejects with a `JellyfinError`, which contains neither.
 */

/** A server as the rest of the app knows it. */
export type JellyfinAccount = Omit<JellyfinServer, 'accessToken' | 'deviceId'>;

type Method = 'get' | 'post' | 'put' | 'delete';

const PROBLEMS: Readonly<Record<HttpProblem, JellyfinProblem>> = {
  unreachable: 'unreachable',
  blocked: 'blocked',
  timeout: 'timeout',
  'no-local-access': 'no-local-access',
  unauthorized: 'signed-out',
  forbidden: 'forbidden',
  moved: 'moved',
  'not-found': 'not-found',
};

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** The name in the list of devices on the server. The model of the phone is nobody's business. */
const deviceName = () => (getAdapters().nativeHooks.isNativeAndroid() ? 'Android' : 'Browser');

const authorization = (deviceId: string, accessToken?: string) => ({
  Authorization: buildJellyfinAuthHeader({
    deviceName: deviceName(),
    deviceId,
    appVersion: __APP_VERSION__,
    ...(accessToken !== undefined && { accessToken }),
  }),
});

/** Exchanges a password for a token. The password is not kept anywhere. */
export async function logIn({
  baseUrl,
  username,
  password,
  deviceId,
}: {
  baseUrl: string;
  username: string;
  password: string;
  deviceId: string;
}): Promise<JellyfinLogin> {
  const { status, body } = await guarded(
    getAdapters().http.post({
      url: loginUrl(baseUrl),
      headers: { ...JSON_HEADERS, ...authorization(deviceId) },
      body: JSON.stringify({ Username: username, Pw: password }),
      followRedirects: false,
    }),
    [password],
  );
  if (status === 401) throw new JellyfinError('wrong-login');
  // Every Jellyfin server knows this address.
  if (status === 404) throw new JellyfinError('not-jellyfin');
  checkStatus(status);
  return readLogin(parseJson(body));
}

/** Requests in the name of one user of a server. */
export class JellyfinSession {
  /** Private in a way that also keeps it out of logs. */
  readonly #headers: Record<string, string>;
  readonly #secrets: readonly string[];

  constructor({ accessToken, deviceId, ...account }: JellyfinServer) {
    this.account = account;
    this.#headers = authorization(deviceId, accessToken);
    this.#secrets = [accessToken];
  }

  readonly account: JellyfinAccount;

  /** The parsed answer, whatever the status is. Null if it is no JSON. */
  async send(
    method: Method,
    url: string,
    body?: string,
  ): Promise<{ status: number; json: unknown }> {
    const answer = await guarded(
      getAdapters().http[method]({
        url,
        headers: { ...JSON_HEADERS, ...this.#headers },
        ...(body !== undefined && { body }),
        followRedirects: false,
      }),
      this.#secrets,
    );
    return { status: answer.status, json: parseJson(answer.body) };
  }

  /** Rejects unless the server agrees. */
  async request(method: Method, url: string): Promise<unknown> {
    const { status, json } = await this.send(method, url);
    checkStatus(status);
    return json;
  }

  getBytes(url: string): Promise<Uint8Array> {
    const request = { url, headers: this.#headers, followRedirects: false };
    return guarded(getAdapters().http.getBytes(request), this.#secrets);
  }

  /** Rejects with the reason of `signal` if that ends the download. */
  download(
    url: string,
    appFile: string,
    onProgress: DownloadProgress,
    signal?: AbortSignal,
  ): Promise<void> {
    const request = { url, headers: this.#headers, followRedirects: false };
    const { http } = getAdapters();
    return guarded(http.download(request, appFile, onProgress, signal), this.#secrets);
  }
}

interface ServerRow {
  id: string;
  name: string;
  base_url: string;
  user_id: string;
  username: string;
  access_token: string;
  device_id: string;
  bookreader_plugin_enabled: number;
  last_synced_at: number | null;
  created_at: number;
}

const toServer = (row: ServerRow): JellyfinServer => ({
  id: row.id,
  name: row.name,
  baseUrl: row.base_url,
  userId: row.user_id,
  username: row.username,
  accessToken: row.access_token,
  deviceId: row.device_id,
  bookreaderPluginEnabled: row.bookreader_plugin_enabled === 1,
  lastSyncedAt: row.last_synced_at,
  createdAt: row.created_at,
});

/** All servers, in the order in which they were added. */
export async function loadSessions(): Promise<JellyfinSession[]> {
  const rows = await getAdapters().database.query<ServerRow>(
    'SELECT * FROM jellyfin_servers ORDER BY created_at, id',
  );
  return rows.map((row) => new JellyfinSession(toServer(row)));
}

/** Null if the server is not connected any more. */
export async function findSession(serverId: string): Promise<JellyfinSession | null> {
  const [row] = await getAdapters().database.query<ServerRow>(
    'SELECT * FROM jellyfin_servers WHERE id = ?',
    [serverId],
  );
  return row ? new JellyfinSession(toServer(row)) : null;
}

export async function openSession(serverId: string): Promise<JellyfinSession> {
  const session = await findSession(serverId);
  if (!session) throw new JellyfinError('signed-out');
  return session;
}

async function guarded<T>(call: Promise<T>, secrets: readonly string[]): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof HttpError) throw new JellyfinError(PROBLEMS[error.reason]);
    // Such as a full disk. Nobody knows what somebody else writes into a message.
    if (!(error instanceof Error)) throw error;
    const message = redactSecrets(error.message, secrets);
    throw message === error.message ? error : new Error(message);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
