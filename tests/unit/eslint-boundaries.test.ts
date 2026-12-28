import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// Proves that the layer rules in eslint.config.js fire. Type-aware rules are switched off
// because the linted snippets are not part of the TypeScript project.
let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({
    overrideConfig: { languageOptions: { parserOptions: { projectService: false } } },
    ruleFilter: ({ ruleId }) => ruleId.startsWith('no-restricted-'),
  });
});

async function violations(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  const fatal = result?.messages.find((message) => message.fatal);
  if (fatal) throw new Error(fatal.message);
  return result?.messages.map((message) => message.ruleId ?? '') ?? [];
}

describe('layer boundaries', () => {
  it.each([
    ['src/core/x.ts', "import 'react';"],
    ['src/core/x.ts', "import '@capacitor/core';"],
    ['src/core/x.ts', "import '@/adapters';"],
    ['src/core/x.ts', "import '../adapters/index';"],
    ['src/core/x.ts', "import '@/services/settings-service';"],
    ['src/core/x.ts', "import '@/workers/sqlite.worker';"],
    ['src/core/deep/x.ts', "import '../../store/ui-store';"],
    ['src/adapters/x.ts', "import 'react';"],
    ['src/adapters/x.ts', "import '@/services/settings-service';"],
    ['src/adapters/database/x.ts', "import '../../services/settings-service';"],
    ['src/workers/x.ts', "import '@/store/ui-store';"],
    ['src/services/x.ts', "import '@capacitor/core';"],
    ['src/services/x.ts', "import '@/store/ui-store';"],
    ['src/engines/epub/x.ts', "import '../../components/common/IconButton';"],
    ['src/store/x.ts', "import '@/adapters';"],
    ['src/pages/x.tsx', "import '@capacitor/core';"],
    ['src/pages/x.tsx', "import '@capgo/capacitor-fast-sql';"],
    ['src/components/common/x.tsx', "import '../../adapters/index';"],
    ['src/core/x.ts', "import 'foliate-js/view.js';"],
    ['src/adapters/x.ts', "import 'foliate-js/view.js';"],
    ['src/services/x.ts', "import 'foliate-js/view.js';"],
    ['src/components/reader/x.tsx', "import 'foliate-js/view.js';"],
    ['src/core/x.ts', "import 'fflate';"],
    ['src/adapters/x.ts', "import 'fflate';"],
    ['src/engines/comic/x.ts', "import 'fflate';"],
    ['src/engines/comic/x.ts', "import 'node-unrar-js';"],
    ['src/engines/comic/x.ts', "import 'libarchive.js/dist/libarchive.js';"],
    ['src/services/x.ts', "import 'libarchive.js';"],
    ['src/components/reader/x.tsx', "import 'fflate';"],
    ['src/components/reader/x.tsx', "import 'libarchive.js';"],
    ['src/components/reader/x.tsx', "import '@/workers/archive.worker';"],
    ['src/pages/x.tsx', "import '../workers/archive.worker';"],
    ['src/components/panels/x.tsx', "import '@/workers/indexer.worker';"],
    ['src/store/x.ts', "import '@/workers/indexer-messages';"],
    ['src/workers/indexer/x.ts', "import '@/services/index-service';"],
    ['src/workers/indexer/x.ts', "import '@/engines/epub/chapter-offsets';"],
    ['src/store/x.ts', "import 'node-unrar-js';"],
    ['src/core/x.ts', "import '@patdx/kuromoji';"],
    ['src/adapters/x.ts', "import '@patdx/kuromoji';"],
    ['src/engines/epub/x.ts', "import '@patdx/kuromoji';"],
    ['src/services/x.ts', "import '@patdx/kuromoji';"],
    ['src/services/x.ts', "import '@patdx/kuromoji/dict/base.dat.gz?url';"],
    ['src/store/x.ts', "import '@patdx/kuromoji/node';"],
    ['src/components/reader/x.tsx', "import '@patdx/kuromoji';"],
    ['src/components/reader/x.tsx', "import '@/workers/kuromoji.worker';"],
    ['src/core/x.ts', "import '@/workers/kuromoji-messages';"],
    ['src/workers/x.ts', "import 'react';"],
    ['src/workers/x.ts', "import 'foliate-js/view.js';"],
    ['src/App.tsx', "import './adapters';"],
    ['src/App.tsx', "import './adapters/index';"],
  ])('%s may not contain %s', async (filePath, code) => {
    expect(await violations(filePath, code)).toEqual(['no-restricted-imports']);
  });

  it('keeps browser globals out of src/core', async () => {
    expect(await violations('src/core/x.ts', 'fetch(window.name);')).toEqual([
      'no-restricted-globals',
      'no-restricted-globals',
    ]);
  });

  it.each([
    ['src/adapters/x.ts', "import '@capacitor/core'; import '@/core/types';"],
    ['src/services/x.ts', "import '@/adapters'; import '@/core/types';"],
    ['src/engines/epub/x.ts', "import 'foliate-js/view.js'; import '@/core/types';"],
    ['src/engines/comic/x.ts', "import '@/workers/archive-messages'; import '@/core/types';"],
    ['src/services/x.ts', "import '@/workers/indexer-messages'; import '@/core/types';"],
    ['src/workers/x.ts', "import 'fflate'; import 'libarchive.js'; import 'node-unrar-js';"],
    ['src/workers/kuromoji.worker.ts', "import '@patdx/kuromoji/dict/base.dat.gz?url';"],
    ['src/workers/kuromoji/x.ts', "import '@patdx/kuromoji';"],
    ['src/services/x.ts', "import '@/workers/kuromoji-messages';"],
    ['src/pages/x.tsx', "import 'react'; import '@/services/app-startup'; import '@/core/types';"],
  ])('%s may contain %s', async (filePath, code) => {
    expect(await violations(filePath, code)).toEqual([]);
  });
});
