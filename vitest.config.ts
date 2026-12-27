import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ['tests/unit/**/*.test.{ts,tsx}'],
      // Tests that need a DOM opt in with a `@vitest-environment jsdom` comment.
      environment: 'node',
      setupFiles: ['tests/unit/setup.ts'],
      restoreMocks: true,
      unstubGlobals: true,
      reporters: ['default', 'junit'],
      outputFile: { junit: 'test-results/vitest-junit.xml' },
    },
  }),
);
