import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import packageJson from './package.json' with { type: 'json' };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  // Bound to loopback only. `./kanso phone` reaches it through `adb reverse`.
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  // Pre-bundling would break sqlite-wasm's `new URL('sqlite3.wasm', import.meta.url)` lookup.
  // The others are loaded on demand. Finding them only then would reload the page in development.
  optimizeDeps: {
    exclude: ['@sqlite.org/sqlite-wasm', 'foliate-js', 'fflate', 'libarchive.js', 'node-unrar-js'],
  },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
