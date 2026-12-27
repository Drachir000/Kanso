import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '@/adapters/database/migrations';

/** Drops comments and all whitespace differences. */
const canonical = (sql: string) =>
  sql
    .replaceAll(/--.*$/gm, '')
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/\s*([(),;])\s*/g, '$1')
    .trim();

function readSpecStatements(): string[] {
  const spec = readFileSync(new URL('../../SPEC.md', import.meta.url), 'utf8');
  const section = spec.split('## 3. Locked SQLite Schema')[1] ?? '';
  const ddl = /```sql\n([\s\S]*?)```/.exec(section)?.[1] ?? '';
  return canonical(ddl)
    .split(';')
    .filter((statement) => statement !== '');
}

describe('schema lock', () => {
  it('keeps migration 1 identical to the DDL in SPEC.md', () => {
    const v1 = MIGRATIONS.find((migration) => migration.version === 1);
    const specStatements = readSpecStatements();

    expect(specStatements.length).toBeGreaterThan(20);
    expect(v1?.statements.map(canonical)).toEqual(specStatements);
  });
});
