import { create } from 'zustand';
import { DEFAULT_APP_SETTINGS, type AppSettings, type ThemeId } from '@/core/types';
import { saveSetting } from '@/services/settings-service';

interface SettingsState {
  theme: ThemeId;
  /** True after the last change could not be stored. */
  saveFailed: boolean;
  hydrate: (settings: AppSettings) => void;
  setTheme: (theme: ThemeId) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  theme: DEFAULT_APP_SETTINGS.theme,
  saveFailed: false,

  hydrate: ({ theme }) => set({ theme, saveFailed: false }),

  setTheme: async (theme) => {
    const previous = get().theme;
    if (theme === previous) return;
    set({ theme, saveFailed: false });
    try {
      await saveSetting('theme', theme);
    } catch (error) {
      console.error('Could not save the theme', error);
      // Leave the theme alone if the user already picked another one in the meantime.
      set((state) => ({ theme: state.theme === theme ? previous : state.theme, saveFailed: true }));
    }
  },
}));
