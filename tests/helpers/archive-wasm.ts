import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { WasmFiles } from '../../src/workers/archive/archive-reader';

const { resolve } = createRequire(import.meta.url);

async function load(path: string): Promise<ArrayBuffer> {
  return new Uint8Array(await readFile(resolve(path))).buffer;
}

/** The real WASM files, from the disk instead of the web server. */
export const wasmFromDisk: WasmFiles = {
  libarchive: () => load('libarchive.js/src/webworker/wasm-gen/libarchive.wasm'),
  unrar: () => load('node-unrar-js/esm/js/unrar.wasm'),
};
