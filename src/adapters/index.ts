import { Capacitor } from '@capacitor/core';
import { runMigrations } from './database/migrations';
import type { DatabaseAdapter, DatabasePersistence } from './database/types';
import type { FileSystemAdapter } from './filesystem/types';
import type { NativeHooksAdapter } from './native/types';

export interface PlatformAdapters {
  readonly database: DatabaseAdapter;
  readonly fileSystem: FileSystemAdapter;
  readonly nativeHooks: NativeHooksAdapter;
  /** `memory` means that nothing is kept after closing the app. */
  readonly persistence: DatabasePersistence;
}

let initialization: Promise<PlatformAdapters> | null = null;
let ready: PlatformAdapters | null = null;

/** Opens and migrates the database once per app start. Concurrent calls share one attempt. */
export function initAdapters(): Promise<PlatformAdapters> {
  initialization ??= (Capacitor.isNativePlatform() ? createAndroid() : createWeb()).then(
    (adapters) => {
      ready = adapters;
      return adapters;
    },
    (error: unknown) => {
      initialization = null;
      throw error;
    },
  );
  return initialization;
}

/** The adapters after `initAdapters()` has resolved. */
export function getAdapters(): PlatformAdapters {
  if (!ready) throw new Error('Platform adapters are not initialized');
  return ready;
}

// Platform modules load on demand, so the browser never loads Android code and vice versa.

async function createAndroid(): Promise<PlatformAdapters> {
  const [
    { AndroidDatabase },
    { AndroidFileSystem },
    { AndroidNativeHooks },
    { installBackButtonHandler },
  ] = await Promise.all([
    import('./database/android-db'),
    import('./filesystem/android-fs'),
    import('./native/android-native'),
    import('./native/android-back-button'),
  ]);

  await installBackButtonHandler();
  const database = new AndroidDatabase();
  await openDatabase(database);
  return {
    database,
    fileSystem: new AndroidFileSystem(),
    nativeHooks: new AndroidNativeHooks(),
    persistence: 'persistent',
  };
}

async function createWeb(): Promise<PlatformAdapters> {
  const [{ WebDatabase }, { WebFileSystem }, { WebNativeHooks }] = await Promise.all([
    import('./database/web-db'),
    import('./filesystem/web-fs'),
    import('./native/web-native'),
  ]);

  const database = new WebDatabase();
  await openDatabase(database);
  return {
    database,
    fileSystem: new WebFileSystem(),
    nativeHooks: new WebNativeHooks(),
    persistence: database.persistence,
  };
}

async function openDatabase(database: DatabaseAdapter): Promise<void> {
  await database.init();
  try {
    await runMigrations(database);
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
}
