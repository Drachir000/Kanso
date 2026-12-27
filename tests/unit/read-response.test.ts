import { describe, expect, it, vi } from 'vitest';
import { readWithSize } from '@/adapters/read-response';

const response = (...chunks: number[][]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(Uint8Array.from(chunk));
        controller.close();
      },
    }),
  );

describe('readWithSize', () => {
  it('fills one buffer that has exactly the right size', async () => {
    const answer = response([1, 2], [3], [4, 5]);
    const whole = vi.spyOn(answer, 'arrayBuffer');
    const bytes = await readWithSize(answer, 5);
    expect(bytes).toEqual(Uint8Array.of(1, 2, 3, 4, 5));
    // Only a buffer without anything around it can be handed over to a worker.
    expect(bytes.buffer.byteLength).toBe(5);
    expect(whole).not.toHaveBeenCalled();
  });

  it.each([0, 3, 4, 9])(
    'still reads everything if the size was wrongly given as %i',
    async (size) => {
      const bytes = await readWithSize(response([1, 2], [3], [4, 5]), size);
      expect(bytes).toEqual(Uint8Array.of(1, 2, 3, 4, 5));
      expect(bytes.buffer.byteLength).toBe(5);
    },
  );

  it('reads an empty file', async () => {
    expect(await readWithSize(response(), 0)).toEqual(new Uint8Array());
    expect(await readWithSize(new Response(null), 0)).toEqual(new Uint8Array());
  });

  it('passes on that reading failed', async () => {
    const broken = new Response(
      new ReadableStream({ start: (controller) => controller.error(new Error('Disk error')) }),
    );
    await expect(readWithSize(broken, 5)).rejects.toThrow('Disk error');
  });
});
