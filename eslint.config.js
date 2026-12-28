import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/*
 * Layer boundaries (ARCHITECTURE.md §2). Dependencies flow strictly downward:
 *   4 presentation (pages, components, store) -> 3 engines, services
 *   -> 2 adapters, workers -> 1 core
 *
 * Patterns match both the `@/` alias and relative imports. ESLint does not merge
 * `no-restricted-imports` across config blocks, so every layer lists its full set.
 * tests/unit/eslint-boundaries.test.ts proves that these rules fire.
 */
const PRESENTATION = ['store', 'pages', 'components'];

/** @param {string[]} folders */
const folderPatterns = (folders) =>
  folders.flatMap((name) => [`@/${name}`, `@/${name}/**`, `**/../${name}`, `**/../${name}/**`]);

const REACT = ['react', 'react/*', 'react-dom', 'react-dom/*', 'zustand', 'zustand/*'];
const NATIVE_PLUGINS = ['@capacitor/*', '@capgo/*', '@sqlite.org/*'];
/** Only `src/engines/epub` may use it, and hides its quirks from everything else. */
const BOOK_RENDERER = ['foliate-js', 'foliate-js/*'];
/** Only `src/workers` may use them, because unpacking would freeze the UI. */
const ARCHIVE_LIBRARIES = [
  'fflate',
  'libarchive.js',
  'libarchive.js/**',
  'node-unrar-js',
  'node-unrar-js/**',
];
/** Only `src/workers` may use it. Its dictionary would freeze the UI and stay in its memory. */
const JAPANESE_ANALYZER = ['@patdx/kuromoji', '@patdx/kuromoji/**'];
/** What belongs into workers. */
const WORKER_LIBRARIES = [...ARCHIVE_LIBRARIES, ...JAPANESE_ANALYZER];

/**
 * @param {string} message
 * @param {string[]} group
 * @returns {import('eslint').Linter.RuleEntry}
 */
const forbid = (message, group) => ['error', { patterns: [{ group, message }] }];

export default defineConfig(
  {
    ignores: ['dist', 'dist-apk', 'android', 'test-results', 'playwright-report', 'coverage'],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      eqeqeq: 'error',
    },
  },
  { files: ['**/*.js'], ...tseslint.configs.disableTypeChecked },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['src/**/*.tsx'],
    ...reactHooks.configs.flat.recommended,
  },
  {
    files: ['src/core/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid(
        'src/core is pure domain logic and imports nothing above it.',
        [
          ...REACT,
          ...NATIVE_PLUGINS,
          ...BOOK_RENDERER,
          ...WORKER_LIBRARIES,
          ...folderPatterns(['adapters', 'workers', 'engines', 'services', ...PRESENTATION]),
        ],
      ),
      'no-restricted-globals': [
        'error',
        ...[
          'window',
          'document',
          'navigator',
          'location',
          'localStorage',
          'sessionStorage',
          'indexedDB',
          'fetch',
          'XMLHttpRequest',
          'WebSocket',
        ].map((name) => ({
          name,
          message: 'src/core must not touch the DOM, storage or network.',
        })),
      ],
    },
  },
  {
    files: ['src/adapters/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid('Adapters may only import src/core.', [
        ...REACT,
        ...BOOK_RENDERER,
        ...WORKER_LIBRARIES,
        ...folderPatterns(['engines', 'services', ...PRESENTATION]),
      ]),
    },
  },
  {
    files: ['src/workers/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid('Workers may only import src/core.', [
        ...REACT,
        ...BOOK_RENDERER,
        ...folderPatterns(['engines', 'services', ...PRESENTATION]),
      ]),
    },
  },
  {
    files: ['src/engines/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid(
        'Engines reach the platform through src/adapters and never import UI.',
        [...REACT, ...NATIVE_PLUGINS, ...WORKER_LIBRARIES, ...folderPatterns(PRESENTATION)],
      ),
    },
  },
  {
    files: ['src/services/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': forbid(
        'Services reach the platform through src/adapters, books through src/engines, and never import UI.',
        [
          ...REACT,
          ...NATIVE_PLUGINS,
          ...BOOK_RENDERER,
          ...WORKER_LIBRARIES,
          ...folderPatterns(PRESENTATION),
        ],
      ),
    },
  },
  {
    files: [
      'src/store/**/*.{ts,tsx}',
      'src/pages/**/*.{ts,tsx}',
      'src/components/**/*.{ts,tsx}',
      'src/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': forbid('UI and stores talk to src/services or src/engines only.', [
        ...NATIVE_PLUGINS,
        ...BOOK_RENDERER,
        ...WORKER_LIBRARIES,
        ...folderPatterns(['adapters', 'workers']),
        // Relative form used by files directly inside src/.
        './adapters',
        './adapters/**',
        './workers',
        './workers/**',
      ]),
    },
  },
);
