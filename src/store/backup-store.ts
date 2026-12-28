import { create } from 'zustand';
import {
  exportBackup,
  ExportUnavailableError,
  inspectBackupJson,
  pickBackup,
  restoreBackupJson,
  type BackupPreview,
} from '@/services/backup-service';
import { loadSettings } from '@/services/settings-service';
import { attempt, notify } from './attempt';
import { useLibraryStore } from './library-store';
import { describeRestore } from './restore-message';
import { useSettingsStore } from './settings-store';
import { useStatsStore } from './stats-store';
import { useUiStore } from './ui-store';
import { useVocabStore } from './vocab-store';

interface BackupState {
  isBusy: boolean;
  /** The backup that the dialog asks about. */
  picked: { json: string; preview: BackupPreview } | null;
  exportAll: () => Promise<void>;
  /** Must be called from a user gesture, because it opens the file picker. */
  pick: () => Promise<void>;
  restore: (options: { includeSettings: boolean }) => Promise<void>;
}

const PROBLEMS = {
  damaged: 'This file isn’t a Kanso backup, or it is damaged.',
  'newer-version': 'This backup comes from a newer version of Kanso. Update the app first.',
} as const;

export const useBackupStore = create<BackupState>()((set, get) => {
  /** Only one at a time. */
  const during = async (action: () => Promise<void>): Promise<void> => {
    if (get().isBusy) return;
    set({ isBusy: true });
    try {
      // Sliders save with a short delay.
      await useSettingsStore.getState().flush();
      await action();
    } finally {
      set({ isBusy: false });
    }
  };

  return {
    isBusy: false,
    picked: null,

    exportAll: () =>
      during(async () => {
        try {
          notify(`Saved as ${await exportBackup()}. Passwords and API keys are not in it.`);
        } catch (error) {
          console.error('Could not export a backup', error);
          const isTooOld = error instanceof ExportUnavailableError;
          notify(isTooOld ? 'Saving files requires Android 11.' : 'Couldn’t save the backup.');
        }
      }),

    pick: async () => {
      await attempt(async () => {
        const json = await pickBackup();
        if (json === null) return;
        const preview = await inspectBackupJson(json);
        if (!preview.valid) {
          notify(PROBLEMS[preview.problem]);
          return;
        }
        set({ picked: { json, preview } });
        const { dismissToast, openPanel } = useUiStore.getState();
        // It would be shown inside of the dialog, although it is about something else.
        dismissToast();
        openPanel({ kind: 'restore-backup' });
      }, 'Couldn’t read this file. Try again.');
    },

    restore: ({ includeSettings }) =>
      during(async () => {
        const { picked } = get();
        if (!picked) return;
        const isRestored = await attempt(async () => {
          const summary = await restoreBackupJson(picked.json, { includeSettings });
          if (includeSettings) {
            const settings = await loadSettings();
            useSettingsStore.getState().hydrate(settings);
            useLibraryStore.getState().hydrate(settings);
          }
          notify(describeRestore(summary));
        }, 'Couldn’t restore the backup. Nothing was changed.');
        if (!isRestored) return;
        set({ picked: null });
        useUiStore.getState().closePanel();
        await useLibraryStore.getState().refresh();
        await useStatsStore.getState().load();
        // Loaded by the panel otherwise.
        if (useVocabStore.getState().items) await useVocabStore.getState().load();
      }),
  };
});
