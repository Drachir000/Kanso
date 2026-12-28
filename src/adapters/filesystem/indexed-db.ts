const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });

/** Resolves once the data is stored. A successful request alone can still be rolled back. */
const committed = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction was aborted'));
  });

/** A small database with one table of values by key. It opens when it is used for the first time. */
export class KeyValueStore {
  private connection: Promise<IDBDatabase> | null = null;

  constructor(
    private readonly database: string,
    private readonly table: string,
  ) {}

  async get(key: string): Promise<unknown> {
    return settled<unknown>((await this.begin('readonly')).get(key));
  }

  async getAll(): Promise<unknown[]> {
    return settled<unknown[]>((await this.begin('readonly')).getAll());
  }

  async set(key: string, value: unknown): Promise<void> {
    const table = await this.begin('readwrite');
    table.put(value, key);
    await committed(table.transaction);
  }

  async delete(key: string): Promise<void> {
    const table = await this.begin('readwrite');
    table.delete(key);
    await committed(table.transaction);
  }

  private async begin(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    this.connection ??= this.open();
    return (await this.connection).transaction(this.table, mode).objectStore(this.table);
  }

  private open(): Promise<IDBDatabase> {
    const request = indexedDB.open(this.database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(this.table);
    return settled(request);
  }
}
