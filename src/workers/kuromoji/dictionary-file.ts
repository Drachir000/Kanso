/** The files of the dictionary, as the library asks for them. */
export type LoadDictionaryFile = (name: string) => Promise<ArrayBuffer>;

const isGzip = (bytes: Uint8Array) => bytes[0] === 0x1f && bytes[1] === 0x8b;

/**
 * Unpacks a file of the dictionary, unless that has happened already: some web servers declare
 * `.gz` files as compressed, and then the browser does it.
 */
export async function unpackDictionaryFile(file: ArrayBuffer): Promise<ArrayBuffer> {
  if (!isGzip(new Uint8Array(file, 0, Math.min(file.byteLength, 2)))) return file;
  const unpacked = new Blob([file]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(unpacked).arrayBuffer();
}
