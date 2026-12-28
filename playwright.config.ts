import { defineConfig, devices } from '@playwright/test';

const isCi = Boolean(process.env.CI);

// Dedicated ports, so tests never collide with a running `./kanso web`.
const DEV_URL = 'http://127.0.0.1:5174';
const BUILT_URL = 'http://127.0.0.1:4174';

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results/playwright',
  fullyParallel: true,
  forbidOnly: isCi,
  retries: 0,
  // CI cancels a job that takes too long, and then nobody learns which test was the reason. This
  // ends the run before that, with a report. Must stay below `timeout-minutes` in ci.yml.
  globalTimeout: isCi ? 12 * 60_000 : 0,
  reporter: [['list'], ['junit', { outputFile: 'test-results/playwright-junit.xml' }]],
  use: { trace: 'retain-on-failure' },
  projects: [
    {
      name: 'dev-server',
      use: { ...devices['Desktop Chrome'], baseURL: DEV_URL },
    },
    {
      // Workers, WASM, bundled fonts and code loaded on demand can break only in the production bundle.
      name: 'built-bundle',
      testMatch: [
        'boot.spec.ts',
        'theme.spec.ts',
        'reader.spec.ts',
        'reading-modes.spec.ts',
        'reader-settings.spec.ts',
        'lightbox.spec.ts',
        'comic-library.spec.ts',
        'comic-reader.spec.ts',
        'annotations.spec.ts',
        'search.spec.ts',
        'library-organization.spec.ts',
        'kanji-hints.spec.ts',
        'dictionary-and-translate.spec.ts',
        'jellyfin.spec.ts',
        'polish-and-backup.spec.ts',
      ],
      use: { ...devices['Desktop Chrome'], baseURL: BUILT_URL },
    },
  ],
  webServer: [
    { command: 'pnpm exec vite --port 5174', url: DEV_URL, reuseExistingServer: false },
    {
      command:
        'pnpm exec vite build --outDir test-results/e2e-dist --emptyOutDir && ' +
        'pnpm exec vite preview --outDir test-results/e2e-dist --port 4174',
      url: BUILT_URL,
      reuseExistingServer: false,
    },
  ],
});
