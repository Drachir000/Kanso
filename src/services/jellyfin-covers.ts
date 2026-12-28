import { z } from 'zod';
import { getAdapters } from '@/adapters';
import { coverUrl, type JellyfinItem } from '@/core/jellyfin';
import { detectImageFormat } from '@/core/magic-bytes';
import { createPool, createQueue } from '@/core/queue';
import { openSession } from './jellyfin-client';
import { appStorage } from './library-service';
import { deleteValue, loadValue, saveValue, type Schema } from './stored-values';

/*
 * Covers of books on a server. Kanso loads them itself, because an address in an `<img>` could not
 * have a header, and the token must not be a part of an address. The last ones stay on the device.
 */

/** Per server. About 15 MB. */
export const MAX_COVERS = 300;
const MAX_REQUESTS = 4;

/** Cover tags by the ID of the book. The one that was not needed for the longest time comes first. */
type CoverIndex = Map<string, string>;
const indexSchema: Schema<[string, string][]> = z.array(z.tuple([z.string(), z.string()]));

const indexKey = (serverId: string) => `jellyfinCovers:${serverId}`;
const coverPath = (serverId: string, itemId: string) => `jellyfin-covers/${serverId}/${itemId}.jpg`;

/** Requests share a connection with everything else that the page wants to know. */
const inPool = createPool(MAX_REQUESTS);
/** Covers that were read from the device since the index was last saved, per server. */
const used = new Map<string, Set<string>>();
/** Changes of files and index, so that a disconnected server really leaves nothing behind. */
const inOrder = createQueue();

/**
 * Null if the book has no cover. The caller owns the URL and must pass it to `URL.revokeObjectURL()`
 * when done. Rejects with the reason of `signal` if nobody wants the cover any more.
 */
export async function loadServerCoverObjectUrl(
  serverId: string,
  { id, coverTag }: Pick<JellyfinItem, 'id' | 'coverTag'>,
  signal?: AbortSignal,
): Promise<string | null> {
  if (coverTag === null) return null;
  const known = await inOrder(() => readCover(serverId, id, coverTag));
  if (known) return toObjectUrl(known);

  const bytes = await inPool(async () => {
    signal?.throwIfAborted();
    const session = await openSession(serverId);
    return session.getBytes(coverUrl(session.account.baseUrl, id));
  });
  if (!detectImageFormat(bytes)) return null;
  // Nobody has to wait for that, and without it the cover is just loaded again next time.
  inOrder(() => keepCover(serverId, id, coverTag, bytes)).catch((error: unknown) =>
    console.info('Could not keep a cover', error),
  );
  return toObjectUrl(bytes);
}

/** Deletes all covers of a server. */
export function forgetCovers(serverId: string): Promise<void> {
  return inOrder(async () => {
    const index = await loadIndex(serverId);
    used.delete(serverId);
    await deleteValue(indexKey(serverId));
    for (const id of index.keys()) await deleteCover(serverId, id);
  });
}

function toObjectUrl(bytes: Uint8Array): string {
  const type = detectImageFormat(bytes)?.mimeType ?? '';
  return URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
}

async function readCover(serverId: string, id: string, tag: string): Promise<Uint8Array | null> {
  const index = await loadIndex(serverId);
  if (index.get(id) !== tag) return null;
  const { fileSystem } = getAdapters();
  const path = coverPath(serverId, id);
  const bytes = await fileSystem.readFileBytes(path, appStorage()).catch(() => null);
  // Saving that each time would cost more than it is worth.
  if (bytes) used.set(serverId, (used.get(serverId) ?? new Set()).add(id));
  return bytes;
}

/** The index comes first, so there is never a file that nobody would delete. */
async function keepCover(serverId: string, id: string, tag: string, bytes: Uint8Array) {
  // It may have been disconnected in the meantime.
  await openSession(serverId);
  const index = await loadIndex(serverId);
  for (const recent of used.get(serverId) ?? []) {
    const itsTag = index.get(recent);
    if (itsTag === undefined) continue;
    index.delete(recent);
    index.set(recent, itsTag);
  }
  used.delete(serverId);
  index.delete(id);
  index.set(id, tag);
  const evicted = [...index.keys()].slice(0, Math.max(0, index.size - MAX_COVERS));
  for (const old of evicted) index.delete(old);
  await saveValue(indexKey(serverId), [...index]);
  await getAdapters().fileSystem.writeAppFile(coverPath(serverId, id), bytes);
  for (const old of evicted) await deleteCover(serverId, old);
}

const loadIndex = async (serverId: string): Promise<CoverIndex> =>
  new Map(await loadValue(indexKey(serverId), indexSchema, []));

async function deleteCover(serverId: string, id: string): Promise<void> {
  await getAdapters()
    .fileSystem.deleteAppFile(coverPath(serverId, id))
    .catch((error: unknown) => console.error('Could not delete a cover', error));
}
