import { describe, expect, it } from 'vitest';
import { assertSingleStatement, countSqlStatements } from '@/core/sql-statement';

describe('countSqlStatements', () => {
  it.each([
    ['SELECT 1', 1],
    ['SELECT 1;', 1],
    ['  SELECT 1 ;  \n ', 1],
    ['SELECT 1; SELECT 2', 2],
    ['SELECT 1;; SELECT 2;', 2],
    ['', 0],
    [' ; ; ', 0],
    ["SELECT 'a;b'", 1],
    ["SELECT 'it''s; fine'", 1],
    ['SELECT ";" AS "x;y"', 1],
    ['SELECT [a;b] FROM `c;d`', 1],
    ['SELECT 1 -- one; two', 1],
    ['-- only; a comment', 0],
    ['/* a; b */ SELECT 1 /* c; */', 1],
    ['SELECT 1 -- note\n; DELETE FROM books', 2],
    ["SELECT 'unterminated; ", 1],
  ])('counts %j as %i', (sql, expected) => {
    expect(countSqlStatements(sql)).toBe(expected);
  });
});

describe('assertSingleStatement', () => {
  it('accepts one statement', () => {
    expect(() => assertSingleStatement('SELECT 1;')).not.toThrow();
  });

  it.each(['SELECT 1; DROP TABLE books', '', '-- nothing'])('rejects %j', (sql) => {
    expect(() => assertSingleStatement(sql)).toThrow(/exactly one SQL statement/);
  });
});
