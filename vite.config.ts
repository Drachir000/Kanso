import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions } from 'vite';
import packageJson from './package.json' with { type: 'json' };

/**
 * Android's build tools unpack every `.gz` asset and drop the ending, so the app would not find the
 * dictionary for Japanese any more. See docs/DECISIONS.md 051.
 */
const assetFileNames = ({ names }: { names: string[] }) =>
  names.some((name) => name.endsWith('.gz'))
    ? 'assets/[name]-[hash].bin'
    : 'assets/[name]-[hash][extname]';

/**
 * Browsers may not talk to DeepL directly, so the desktop app asks its own server to do that. Only
 * translating is passed on. See `src/adapters/http/web-http.ts`.
 */
const relays: Record<string, ProxyOptions> = {
  '^/relay/deepl/v2/translate$': {
    target: 'https://api-free.deepl.com',
    changeOrigin: true,
    rewrite: (path) => path.replace('/relay/deepl', ''),
    configure: (proxy) => {
      proxy.on('proxyReq', (request) => {
        for (const header of ['origin', 'referer', 'cookie']) request.removeHeader(header);
      });
    },
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  // Bound to loopback only. `./kanso phone` reaches it through `adb reverse`.
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: relays },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy: relays },
  // Pre-bundling would break sqlite-wasm's `new URL('sqlite3.wasm', import.meta.url)` lookup.
  // The others are loaded on demand. Finding them only then would reload the page in development.
  optimizeDeps: {
    exclude: [
      '@sqlite.org/sqlite-wasm',
      'foliate-js',
      'fflate',
      'libarchive.js',
      'node-unrar-js',
      '@patdx/kuromoji',
    ],
  },
  worker: { format: 'es', rollupOptions: { output: { assetFileNames } } },
  build: {
    target: 'es2022',
    // The small files of the dictionary stay files, like the large ones.
    assetsInlineLimit: (path) => (path.endsWith('.gz') ? false : undefined),
    rollupOptions: { output: { assetFileNames } },
  },
});
