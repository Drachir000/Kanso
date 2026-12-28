# Database

One SQLite schema on both platforms, behind `DatabaseAdapter` (`src/adapters/database/types.ts`).

|             | Web                                                   | Android                                 |
| ----------- | ----------------------------------------------------- | --------------------------------------- |
| Class       | `WebDatabase`                                         | `AndroidDatabase`                       |
| Engine      | `@sqlite.org/sqlite-wasm` in `sqlite.worker.ts`       | `@capgo/capacitor-fast-sql` + SQLCipher |
| File        | OPFS `/kanso-database/` (names are managed by SQLite) | `files/kanso.db`                        |
| Connections | one, exclusive                                        | one                                     |

Both extend `GuardedDatabase`, which holds the shared rules. `MemoryDatabase` is for unit tests.

## Rules

**One statement per call.** Android prepares only the first statement of a string and silently drops
the rest. `GuardedDatabase` rejects such strings on both platforms, so mistakes surface on the web.

**The schema is locked.** To change it: update `SPEC.md` §3, append a migration to `MIGRATIONS` in
`migrations.ts`, extend the tests. Never edit a released migration. The statement guard counts the
semicolons in a trigger body, so migrations with triggers need it extended first.

**Every open** sets WAL and foreign keys, reads both back, and fails if either is not active.

**Migrations** run in one transaction each. A database newer than the app is refused, not touched.

## Transactions

`transaction(fn)` queues behind other transactions. Two consequences of the locked interface, which
has no transaction handle:

- Nesting deadlocks: the inner call waits for the outer one.
- An unrelated `execute()` that runs while a transaction is open becomes part of it, and is lost if
  that transaction rolls back. Keep transactions short and free of unrelated awaits.

## Web specifics

- WAL needs `PRAGMA locking_mode = EXCLUSIVE` first, because WASM has no shared memory. The worker
  sets it right after opening.
- Only one tab can use the database. The worker holds the Web Lock `kanso-database` for its whole
  life. Another tab waits 3 seconds and then reports `in-use`.
- `preserveOnInitFailure: true` is essential. Without it, a failed start **deletes the database**.
- Without OPFS (some private windows) the database lives in memory and the UI says so. Every other
  error is shown. Falling back silently would look like data loss.

## Android specifics

- Android's own SQLite has no FTS5. SQLCipher brings one that does. The key in `android-db.ts` is
  fixed and public: it is not a security feature, and changing it orphans existing databases.
- Never pass `walMode: true` or `performancePresets: true` to fast-sql. Both run PRAGMAs that return
  a row through a call that SQLCipher rejects, so connecting fails. Use `query()` for such PRAGMAs.
- `BEGIN` and `COMMIT` must go through the plugin's transaction methods, which track their own state.
- fast-sql talks HTTP over loopback, hence `network_security_config.xml`.
- fast-sql is patched, because every query took 40 ms longer than necessary ([decision 055](../DECISIONS.md)).

## Dictionary packs

They are databases of their own, behind `DictionaryDbAdapter`, and never touch `kanso.db`. All of them are plain SQLite and
read-only ([decision 054](../DECISIONS.md)).

|          | Web                                                | Android                             |
| -------- | -------------------------------------------------- | ----------------------------------- |
| Class    | `WebDictionaries`                                  | `AndroidDictionaries`               |
| Opened   | in memory, in a second worker `kanso-dictionaries` | by fast-sql with `encrypted: false` |
| File     | app file `dicts/<id>.db`                           | `files/dict_<id>.db`                |
| New file | opened as `#staged`                                | moved to `files/dict-staged.db`     |

`stage()` opens a file for checking. Then either `commit(id)` or `discard()` has to follow. `remove()` closes a pack before it
deletes the file. [japanese-nlp.md](japanese-nlp.md#the-dictionary) says what the packs are used for.

## Bookmarks and highlights

`annotation-service.ts` is the only code that uses these tables. `saved_vocab` belongs to `vocab-service.ts`.

- A bookmark has either `location_cfi` (ebooks) or `page_index` (comics). The service refuses both and neither.
- `label` and `note` are empty strings, never NULL.
- SQL can only sort by `chapter_index`. The order within a chapter comes from `core/cfi.ts`, because CFIs do not
  sort as text (`/10` comes after `/2`).
- Undo inserts the old row again, with the same id and dates.
- Deleting a book deletes both through `ON DELETE CASCADE`.

## Full-text search

`book_text_fts` is an external-content FTS5 table over `book_chunks`, and nothing keeps the two in sync automatically.
`index-service.ts` is the only code that writes to either. [search-and-series.md](search-and-series.md) has the details.

- **Inserting** a paragraph does not index it. `storeBatch()` does both.
- **Deleting** a book cascades to `book_chunks` but leaves the index behind, and later searches fail. So `deleteBook()`
  calls `deleteText()` first, in the same transaction. Never delete from `books` or `book_chunks` in another way.
- **Terms shorter than 3 characters** never match a trigram index. `search-service.ts` goes through the text instead.
- `progress.char_offset` counts like `book_chunks.char_offset`. For comics it stays 0.
