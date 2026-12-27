/**
 * The WASM build of libarchive inside of `libarchive.js`. The package has no types for it, because
 * it is meant to be used through a class with a worker of its own. See docs/DECISIONS.md 022.
 */
declare module 'libarchive.js/src/webworker/wasm-gen/libarchive.js' {
  type NativeType = 'number' | 'string' | null;

  export interface LibarchiveModule {
    /** Replaced whenever the memory grows, so never keep a reference. */
    HEAPU8: Uint8Array;
    _malloc(size: number): number;
    _free(pointer: number): void;
    cwrap(name: string, result: NativeType, parameters: NativeType[]): unknown;
  }

  export default function createModule(options: {
    instantiateWasm: (
      imports: WebAssembly.Imports,
      onReady: (instance: WebAssembly.Instance) => void,
    ) => object;
    print: (text: string) => void;
    printErr: (text: string) => void;
  }): Promise<LibarchiveModule>;
}
