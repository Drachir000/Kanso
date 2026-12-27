const QUOTE_PAIRS: Readonly<Record<string, string>> = { "'": "'", '"': '"', '`': '`', '[': ']' };

/**
 * Counts the SQL statements in a string, ignoring semicolons inside string literals,
 * quoted identifiers and comments. A trailing semicolon does not start a new statement.
 *
 * `CREATE TRIGGER ... BEGIN ...; END` contains real semicolons and counts as several.
 */
export function countSqlStatements(sql: string): number {
  let count = 0;
  let hasContent = false;
  let i = 0;

  while (i < sql.length) {
    const char = sql.charAt(i);

    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end + 1;
      continue;
    }
    if (sql.startsWith('/*', i)) {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      continue;
    }

    const closingQuote = QUOTE_PAIRS[char];
    if (closingQuote !== undefined) {
      hasContent = true;
      // A doubled quote ('it''s') closes and reopens immediately, which still ends up balanced.
      const end = sql.indexOf(closingQuote, i + 1);
      i = end === -1 ? sql.length : end + 1;
      continue;
    }

    if (char === ';') {
      if (hasContent) count += 1;
      hasContent = false;
    } else if (!/\s/.test(char)) {
      hasContent = true;
    }
    i += 1;
  }

  return hasContent ? count + 1 : count;
}

/** Throws unless the string holds exactly one SQL statement. */
export function assertSingleStatement(sql: string): void {
  const count = countSqlStatements(sql);
  if (count !== 1) {
    throw new Error(
      `Expected exactly one SQL statement but found ${count}: ${sql.trim().slice(0, 120)}`,
    );
  }
}
