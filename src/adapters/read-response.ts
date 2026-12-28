/**
 * Reads an answer into one buffer of the right size.
 *
 * The local server of Capacitor does not say how long a file is. Without that, `arrayBuffer()` has
 * to guess and copies everything whenever its buffer is full, which takes several times the memory
 * of a large comic. A wrong `size` only costs that advantage, and so does 0 if nobody knows it.
 *
 * `onProgress` hears how many bytes have arrived.
 */
export async function readWithSize(
  response: Response,
  size: number,
  onProgress?: (received: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  let bytes = new Uint8Array(size);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > bytes.length) {
      const larger = new Uint8Array(Math.max(length + value.length, bytes.length * 2));
      larger.set(bytes.subarray(0, length));
      bytes = larger;
    }
    bytes.set(value, length);
    length += value.length;
    onProgress?.(length);
  }
  return length === bytes.length ? bytes : bytes.slice(0, length);
}
