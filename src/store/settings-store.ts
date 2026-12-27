import { create } from 'zustand';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@/core/types';
import { saveSetting } from '@/services/settings-service';

interface SettingsState extends AppSettings {
  /** The setting whose last change could not be stored. */
  unsaved: keyof AppSettings | null;
  hydrate: (settings: AppSettings) => void;
  /** Applies at once and is undone if it cannot be stored. */
  change: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  ...DEFAULT_APP_SETTINGS,
  unsaved: null,

  hydrate: (settings) => set({ ...settings, unsaved: null }),

  change: async (key, value) => {
    const previous = get()[key];
    if (value === previous) return;
    set({ [key]: value, unsaved: null });
    try {
      await saveSetting(key, value);
    } catch (error) {
      console.error(`Could not save the setting "${key}"`, error);
      // Leave the setting alone if the user already picked another value in the meantime.
      set((state) => ({ [key]: state[key] === value ? previous : state[key], unsaved: key }));
    }
  },
}));
