import { initAdapters } from '@/adapters';
import { DatabaseOpenError } from '@/adapters/database/types';
import type { AppSettings } from '@/core/types';
import { loadSettings } from './settings-service';

export interface StartupResult {
  settings: AppSettings;
  /** False when the browser cannot store data, so everything is lost on close. */
  savesData: boolean;
}

export type StartupFailureReason = 'in-use' | 'newer-version' | 'open-failed';

export interface StartupFailure {
  reason: StartupFailureReason;
  detail: string;
}

/** Opens the database, applies migrations and loads the settings. */
export async function startApp(): Promise<StartupResult> {
  const { persistence } = await initAdapters();
  return { settings: await loadSettings(), savesData: persistence === 'persistent' };
}

export function describeStartupFailure(error: unknown): StartupFailure {
  return {
    reason: error instanceof DatabaseOpenError ? error.code : 'open-failed',
    detail: error instanceof Error ? error.message : String(error),
  };
}
