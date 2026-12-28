import type { Database, PreparedStatement, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import {
  entryValues,
  formRow,
  INSERT_ENTRY,
  INSERT_KANJI,
  INSERT_META,
  kanjiValues,
  metaRows,
  PACK_INDEXES,
  PACK_TABLES,
  type PackEntry,
  type PackKanji,
  type PackMeta,
} from '@/core/dict-pack';

/** Writes a pack in memory. What `scripts/build-dict-db.ts` does with files. */
export class PackWriter {
  private entryCount = 0;
  private kanjiCount = 0;
  private readonly db: Database;
  private readonly statements: PreparedStatement[] = [];
  private readonly insertEntry: PreparedStatement;
  private readonly insertKanji: PreparedStatement;
  private readonly insertMeta: PreparedStatement;

  constructor(private readonly sqlite: Sqlite3Static) {
    this.db = new sqlite.oo1.DB(':memory:');
    try {
      // Nobody needs a way back. Whatever fails here ends with this database.
      this.db.exec('PRAGMA journal_mode = OFF');
      for (const table of PACK_TABLES) this.db.exec(table);
      this.db.exec('BEGIN');
      this.insertEntry = this.prepare(INSERT_ENTRY);
      this.insertKanji = this.prepare(INSERT_KANJI);
      this.insertMeta = this.prepare(INSERT_META);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  addEntry(entry: PackEntry): void {
    this.insertEntry.bind(entryValues(entry)).stepReset();
    this.entryCount += 1;
  }

  addKanji(kanji: PackKanji): void {
    this.insertKanji.bind(kanjiValues(kanji)).stepReset();
    this.kanjiCount += 1;
  }

  /** The content of the finished file. Nothing can be added after that. */
  finish(meta: PackMeta, forms: ReadonlyMap<string, ReadonlySet<string>>): Uint8Array {
    if (this.entryCount === 0) throw new Error('There are no words in these files');
    const { entryCount, kanjiCount } = this;
    for (const row of metaRows(meta, { entryCount, kanjiCount })) this.addMeta(row);
    for (const [form, words] of forms) this.addMeta(formRow(form, words));
    this.db.exec('COMMIT');
    for (const index of PACK_INDEXES) this.db.exec(index);
    return this.sqlite.capi.sqlite3_js_db_export(this.db);
  }

  close(): void {
    for (const statement of this.statements) statement.finalize();
    this.statements.length = 0;
    this.db.close();
  }

  private addMeta(row: [string, string]): void {
    this.insertMeta.bind(row).stepReset();
  }

  private prepare(sql: string): PreparedStatement {
    const statement = this.db.prepare(sql);
    this.statements.push(statement);
    return statement;
  }
}
