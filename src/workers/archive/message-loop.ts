import {
  ArchiveError,
  type ArchiveRequest,
  type ArchiveResponse,
  type ExtractedEntry,
} from '@/workers/archive-messages';
import type { ArchiveHost } from './archive-host';

type Reply = (response: ArchiveResponse, transfer: Transferable[]) => void;

/**
 * Answers every request exactly once. Requests run one after another, so closing an archive always
 * comes after opening it.
 */
export function createMessageLoop(
  host: ArchiveHost,
  reply: Reply,
): (request: ArchiveRequest) => void {
  let queue = Promise.resolve();
  return (request) => {
    queue = queue.then(async () => {
      const { id } = request;
      try {
        const value = await host.handle(request);
        const transfer =
          request.type === 'extractEntry' ? [(value as ExtractedEntry).bytes.buffer] : [];
        reply({ id, ok: true, value }, transfer);
      } catch (error) {
        reply({ id, ok: false, error: describeError(error) }, []);
      }
    });
  };
}

function describeError(error: unknown): Extract<ArchiveResponse, { ok: false }>['error'] {
  if (error instanceof ArchiveError) return { message: error.message, code: error.code };
  // Buffers that do not fit into memory.
  if (error instanceof RangeError) return { message: error.message, code: 'too-large' };
  return { message: error instanceof Error ? error.message : String(error) };
}
