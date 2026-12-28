import type { SqliteCommand } from '../../src/adapters/database/sqlite-messages';
import {
  loadSqlite,
  openReadOnly,
  type SqliteWasmEngine,
} from '../../src/adapters/database/sqlite-wasm-engine';
import type { DictionaryClient } from '../../src/adapters/database/web-dictionaries';

/** Does what `sqlite.worker.ts` does for dictionaries, because Node.js has no web workers. */
export class InThreadDictionaryClient implements DictionaryClient {
  static readonly open = new Set<InThreadDictionaryClient>();
  isUsable = true;
  private readonly databases = new Map<string, SqliteWasmEngine>();

  constructor() {
    InThreadDictionaryClient.open.add(this);
  }

  /** Names of the packs that are open at the moment, in all clients. */
  static get openPacks(): string[] {
    return [...this.open].flatMap((client) => [...client.databases.keys()]);
  }

  async send<T>(command: SqliteCommand, transfer: Transferable[] = []): Promise<T> {
    // Like in a real worker, the sender loses what it hands over.
    return (await this.answer(structuredClone(command, { transfer }))) as T;
  }

  terminate(): void {
    this.isUsable = false;
    for (const database of this.databases.values()) database.close();
    this.databases.clear();
    InThreadDictionaryClient.open.delete(this);
  }

  private async answer(command: SqliteCommand): Promise<unknown> {
    switch (command.type) {
      case 'open-dictionary':
        this.databases.set(command.name, openReadOnly(await loadSqlite(), command.bytes));
        return undefined;
      case 'query-dictionary': {
        const database = this.databases.get(command.name);
        if (!database) throw new Error('The dictionary is not open');
        return database.query(command.statement, command.params);
      }
      case 'close-dictionary':
        this.databases.get(command.name)?.close();
        this.databases.delete(command.name);
        return undefined;
      default:
        throw new Error(`Not about dictionaries: ${command.type}`);
    }
  }
}
