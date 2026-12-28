# Reading time and backups

## Reading time

```text
reader-store, comic-store -> ReadingSessionTracker -> reading_sessions -> stats-service -> stats-store -> ReadingStats
```

- `start()` when the book is on the screen, `noteActivity()` for page turns, scrolling, taps, keys, selections and panels, `close()` with
  the book. Hiding the app ends a session, and coming back starts the next one.
- A page counts for at most five minutes. After that, somebody has probably put the device away. The next sign of life starts a new
  session, and the pause counts for neither.
- Sessions under five seconds are not stored.
- A look into another volume is only measured from "Stay here" on, like its position.
- One `INSERT` per session, sent at once when the app is hidden, because Android may end it right after that. There is no row for a
  session that is still running.
- The rows disappear with their book (`ON DELETE CASCADE`).

All rules and `formatDuration()` are in `core/reading-stats.ts`.

## Backups

```text
exportBackup()   all tables in one transaction -> KansoBackupV1Schema.parse() -> exportTextFile()
pickBackup() -> inspectBackupJson() -> RestoreDialog -> restoreBackupJson()   one transaction, all or nothing
```

| Part                                  | Matched by                                          | If both sides have it                    |
| ------------------------------------- | --------------------------------------------------- | ---------------------------------------- |
| Books                                 | `file_hash`                                         | never created, only filled in            |
| Position, reading status              | book                                                | the later `updatedAt` wins               |
| Series                                | id, then name and kind                              | what the reader arranged beats detection |
| Shelves                               | name, regardless of case                            | stays                                    |
| Bookmarks                             | id, or book and place                               | stays                                    |
| Highlights                            | id, or book and range                               | the later `updatedAt` wins               |
| Glossary                              | id, or series, term and definition                  | stays                                    |
| Saved words                           | id, or word, reading, meaning, sentence, book title | stays                                    |
| Reading sessions                      | id, or book and start                               | stays                                    |
| Settings, if the reader ticks the box | key                                                 | the backup wins                          |

- **What is in it** is a list of what is allowed, not of what is forbidden ([decision 073](../DECISIONS.md)). Never in a backup: books,
  covers, file paths, servers and their tokens, keys for translation, dictionaries, imported fonts, watched folders.
- **Ids of books differ** between devices. Every row about a book has its `fileHash` instead, also `comicReadingModes`.
- **Books that are missing** are counted and named, and their rows are left out. Once the book is on the device, the same file brings
  them along.
- A **glossary** goes to the series with the same id, then to that of a volume that both sides have, then to one with the same name.
  Without any of them it is skipped.
- The **preview** counts what is in the file about books on this device. The message afterwards counts what was new.
- What was deleted after the backup comes back with it. The dialog says so.
- `restoreBackupJson()` changes the database only. `backup-store` loads settings, library, words and stats again. A slider that was
  just moved is saved before the export.

### Adding something to the backup

1. A field in `backup-schema.ts`. Give it a default, or files from before cannot be read any more.
2. Reading and merging in `backup-service.ts`, with a key in `backup-merge.ts`.
3. A row in the round trip of `backup-service.test.ts`, which also restores everything twice.

A setting only needs its key in `BACKUP_SETTING_KEYS`. Never add one that holds a key, a token, a path or the id of a file.

A change that older versions of Kanso would misunderstand needs a new `version`. They refuse such a file and say that it comes from a
newer version.
